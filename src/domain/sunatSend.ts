import { base64ToBytes, bytesToBase64 } from './ublSign';
import { xmlText } from './ublBoleta';
import { unzip, zipOne } from './zip';

/**
 * Envío de la boleta firmada a SUNAT (bloque 251, fase 3): zip con el XML, SOAP `sendBill` con usuario SOL en
 * WS-Security, y lectura de la constancia de recepción (CDR). Puro salvo `fetch`, que se inyecta: corre en el Worker
 * (nunca en el navegador: ahí irían la clave SOL y el certificado) y en las pruebas con un `fetch` falso.
 *
 * El ambiente beta es gratis y acepta el RUC de prueba con el usuario «MODDATOS» y un certificado propio; el de
 * producción necesita el RUC real, usuario SOL y un certificado válido (bloque 252, con costo).
 */

export const SUNAT_BETA_URL = 'https://e-beta.sunat.gob.pe/ol-ti-itcpfegem-beta/billService';
/** Usuario y clave públicos del beta (los publica SUNAT); no son secretos. */
export const SUNAT_BETA_USER = 'MODDATOS';

export interface SunatCredentials {
  /** RUC + usuario SOL, p. ej. «20000000001MODDATOS». */
  username: string;
  password: string;
}

export const betaCredentials = (ruc: string): SunatCredentials => ({ username: `${ruc}${SUNAT_BETA_USER}`, password: SUNAT_BETA_USER });

export function sendBillEnvelope(zipName: string, zipB64: string, cred: SunatCredentials): string {
  return (
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://service.sunat.gob.pe" ' +
    'xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">' +
    `<soapenv:Header><wsse:Security><wsse:UsernameToken><wsse:Username>${xmlText(cred.username)}</wsse:Username>` +
    `<wsse:Password>${xmlText(cred.password)}</wsse:Password></wsse:UsernameToken></wsse:Security></soapenv:Header>` +
    `<soapenv:Body><ser:sendBill><fileName>${xmlText(zipName)}</fileName><contentFile>${zipB64}</contentFile></ser:sendBill></soapenv:Body>` +
    '</soapenv:Envelope>'
  );
}

/** Lo que respondió SUNAT, ya leído. `accepted` solo con CDR y código 0 (las observaciones no la rechazan). */
export type SunatResult =
  | { kind: 'cdr'; accepted: boolean; code: string; description: string; notes: string[]; cdrXml: string; cdrZipB64: string }
  | { kind: 'rechazo'; code: string; message: string }
  | { kind: 'error'; message: string };

const tag = (xml: string, name: string) => xml.match(new RegExp(`<(?:[\\w-]+:)?${name}[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`))?.[1];
const unescape = (t: string) =>
  t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

/** Lee el CDR (XML ApplicationResponse): código, descripción y observaciones. */
export function readCdr(cdrXml: string): { code: string; description: string; notes: string[] } | null {
  const response = tag(cdrXml, 'DocumentResponse') ?? cdrXml;
  const code = tag(response, 'ResponseCode');
  if (code === undefined) return null;
  const notes = [...cdrXml.matchAll(/<(?:[\w-]+:)?Note[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?Note>/g)].map((m) => unescape(m[1]));
  return { code: unescape(code), description: unescape(tag(response, 'Description') ?? ''), notes };
}

/** Interpreta la respuesta SOAP de `sendBill`: CDR (aceptada / rechazada en el CDR) o un Fault con su código. */
export async function readSendBillResponse(status: number, body: string): Promise<SunatResult> {
  const fault = tag(body, 'Fault');
  if (fault !== undefined) {
    const code = unescape(tag(fault, 'faultcode') ?? '').replace(/^[\w-]+:/, '').replace(/^(?:Client|Server)\./, '');
    return { kind: 'rechazo', code, message: unescape(tag(fault, 'faultstring') ?? 'Sin detalle') };
  }
  const b64 = tag(body, 'applicationResponse');
  if (!b64) return { kind: 'error', message: status >= 400 ? `SUNAT respondió HTTP ${status}` : 'Respuesta de SUNAT sin constancia (CDR)' };
  const cdrZipB64 = b64.replace(/\s+/g, '');
  let cdrXml: string;
  try {
    const entries = await unzip(base64ToBytes(cdrZipB64));
    const xml = entries.find((e) => /\.xml$/i.test(e.name));
    if (!xml) return { kind: 'error', message: 'El CDR no trae XML' };
    cdrXml = new TextDecoder().decode(xml.data);
  } catch (e) {
    return { kind: 'error', message: `No se pudo abrir el CDR: ${(e as Error).message}` };
  }
  const cdr = readCdr(cdrXml);
  if (!cdr) return { kind: 'error', message: 'El CDR no trae código de respuesta' };
  return { kind: 'cdr', accepted: cdr.code === '0', ...cdr, cdrXml, cdrZipB64 };
}

export interface SendBillInput {
  /** Nombre sin extensión: `ublFileName(boleta)` («20000000001-03-B001-7»). */
  fileName: string;
  signedXml: string;
  credentials: SunatCredentials;
  url?: string;
  fetch: typeof fetch;
  /** Milisegundos antes de darse por vencido (SUNAT a veces tarda). */
  timeoutMs?: number;
  now?: Date;
}

export async function sendBill(input: SendBillInput): Promise<SunatResult> {
  const zip = zipOne(`${input.fileName}.xml`, new TextEncoder().encode(input.signedXml), input.now);
  const envelope = sendBillEnvelope(`${input.fileName}.zip`, bytesToBase64(zip), input.credentials);
  try {
    const res = await input.fetch(input.url ?? SUNAT_BETA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: 'urn:sendBill' },
      body: envelope,
      signal: AbortSignal.timeout(input.timeoutMs ?? 20_000),
    });
    return await readSendBillResponse(res.status, await res.text());
  } catch (e) {
    const name = (e as Error).name;
    return { kind: 'error', message: name === 'TimeoutError' || name === 'AbortError' ? 'SUNAT no respondió a tiempo' : 'Sin conexión con SUNAT' };
  }
}

/** Texto corto para la persona en caja. */
export function sunatResultText(r: SunatResult): string {
  if (r.kind === 'cdr') {
    if (!r.accepted) return `SUNAT la rechazó (${r.code}): ${r.description}`;
    return r.notes.length ? `Aceptada por SUNAT, con ${r.notes.length} observación(es)` : 'Aceptada por SUNAT';
  }
  if (r.kind === 'rechazo') return `SUNAT no la recibió (${r.code}): ${r.message}`;
  return r.message;
}
