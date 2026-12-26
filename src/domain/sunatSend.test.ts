import { describe, expect, it } from 'vitest';
import { boletaFromSale } from './boleta';
import { betaCredentials, readCdr, sendBill, sendBillEnvelope, sunatResultText, SUNAT_BETA_URL } from './sunatSend';
import type { Sale } from './types';
import { boletaUbl, ublFileName } from './ublBoleta';
import { base64ToBytes, bytesToBase64, signUbl, webCryptoSigner } from './ublSign';
import { crc32, unzip, zipOne } from './zip';

const enc = (t: string) => new TextEncoder().encode(t);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

const cdrXml = (code: string, description: string, notes: string[] = []) =>
  '<?xml version="1.0" encoding="UTF-8"?><ar:ApplicationResponse xmlns:ar="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" ' +
  'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">' +
  notes.map((n) => `<cbc:Note>${n}</cbc:Note>`).join('') +
  `<cac:DocumentResponse><cac:Response><cbc:ReferenceID>B001-7</cbc:ReferenceID><cbc:ResponseCode>${code}</cbc:ResponseCode>` +
  `<cbc:Description>${description}</cbc:Description></cac:Response></cac:DocumentResponse></ar:ApplicationResponse>`;

const soapCdr = (xml: string) =>
  '<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/"><soap-env:Body><br:sendBillResponse xmlns:br="http://service.sunat.gob.pe">' +
  `<applicationResponse>${bytesToBase64(zipOne('R-20000000001-03-B001-7.xml', enc(xml)))}</applicationResponse></br:sendBillResponse></soap-env:Body></soap-env:Envelope>`;

const fakeFetch = (status: number, body: string, seen: { url?: string; body?: string } = {}) =>
  (async (url: string, init: RequestInit) => {
    seen.url = url;
    seen.body = String(init.body);
    return new Response(body, { status });
  }) as unknown as typeof fetch;

describe('zip mínimo (bloque 251, fase 3)', () => {
  it('CRC-32 estándar', () => {
    expect(crc32(enc('123456789'))).toBe(0xcbf43926);
  });

  it('escribe un zip de un archivo y lo vuelve a leer', async () => {
    const data = enc('<Invoice>ñandú</Invoice>');
    const entries = await unzip(zipOne('20000000001-03-B001-7.xml', data, new Date(2026, 11, 25, 14, 3, 10)));
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('20000000001-03-B001-7.xml');
    expect(dec(entries[0].data)).toBe('<Invoice>ñandú</Invoice>');
  });

  it('rechaza lo que no es un zip o está dañado', async () => {
    await expect(unzip(enc('hola'))).rejects.toThrow('no es un zip');
    const z = zipOne('a.xml', enc('abc'));
    z[31 + 5] ^= 0xff; // un byte del contenido
    await expect(unzip(z)).rejects.toThrow('CRC');
  });
});

describe('sendBill al beta de SUNAT', () => {
  it('arma el SOAP con WS-Security y el zip en base64', async () => {
    const env = sendBillEnvelope('20000000001-03-B001-7.zip', 'QUJD', betaCredentials('20000000001'));
    expect(env).toContain('<wsse:Username>20000000001MODDATOS</wsse:Username><wsse:Password>MODDATOS</wsse:Password>');
    expect(env).toContain('<ser:sendBill><fileName>20000000001-03-B001-7.zip</fileName><contentFile>QUJD</contentFile>');
    const seen: { url?: string; body?: string } = {};
    await sendBill({ fileName: 'F', signedXml: '<Invoice/>', credentials: betaCredentials('1'), fetch: fakeFetch(200, soapCdr(cdrXml('0', 'ok')), seen) });
    expect(seen.url).toBe(SUNAT_BETA_URL);
    const zipB64 = seen.body!.match(/<contentFile>([^<]+)</)![1];
    const [entry] = await unzip(base64ToBytes(zipB64));
    expect([entry.name, dec(entry.data)]).toEqual(['F.xml', '<Invoice/>']);
  });

  it('CDR con código 0 = aceptada; las observaciones se leen', async () => {
    const xml = cdrXml('0', 'La Boleta numero B001-7, ha sido aceptada', ['4287 - El precio unitario no cuadra']);
    const r = await sendBill({ fileName: 'F', signedXml: '<x/>', credentials: betaCredentials('1'), fetch: fakeFetch(200, soapCdr(xml)) });
    expect(r).toMatchObject({ kind: 'cdr', accepted: true, code: '0', notes: ['4287 - El precio unitario no cuadra'] });
    expect(sunatResultText(r)).toBe('Aceptada por SUNAT, con 1 observación(es)');
    expect(readCdr(cdrXml('2335', 'El documento electrónico ingresado ha sido alterado'))).toMatchObject({ code: '2335' });
  });

  it('un Fault de SUNAT es un rechazo con su código; sin red es un error claro', async () => {
    const fault =
      '<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/"><soap-env:Body><soap-env:Fault>' +
      '<faultcode>soap-env:Client.0306</faultcode><faultstring>No se puede leer (parsear) el archivo XML</faultstring></soap-env:Fault></soap-env:Body></soap-env:Envelope>';
    const r = await sendBill({ fileName: 'F', signedXml: '<x/>', credentials: betaCredentials('1'), fetch: fakeFetch(500, fault) });
    expect(r).toEqual({ kind: 'rechazo', code: '0306', message: 'No se puede leer (parsear) el archivo XML' });
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await sendBill({ fileName: 'F', signedXml: '<x/>', credentials: betaCredentials('1'), fetch: offline })).toEqual({ kind: 'error', message: 'Sin conexión con SUNAT' });
    expect(sunatResultText(await sendBill({ fileName: 'F', signedXml: '<x/>', credentials: betaCredentials('1'), fetch: fakeFetch(200, '<ok/>') }))).toBe(
      'Respuesta de SUNAT sin constancia (CDR)',
    );
  });
});

// Envío real al beta (gratis, datos de prueba): SUNAT_BETA_DIR=<carpeta con key.pem y cert.pem de prueba> → manda una
// boleta de prueba y deja el CDR en la carpeta. No corre en npm test.
const nodeFs = 'node:fs';
describe('beta real de SUNAT (solo con SUNAT_BETA_DIR)', () => {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  it.skipIf(!env.SUNAT_BETA_DIR)('la boleta de prueba es aceptada', async () => {
    const fs: { readFileSync(f: string, e: string): string; writeFileSync(f: string, s: string | Uint8Array): void } = await import(/* @vite-ignore */ nodeFs);
    const dir = env.SUNAT_BETA_DIR!;
    const sale: Sale = {
      id: 'beta',
      number: Number(env.SUNAT_BETA_NUMERO ?? 1),
      createdAt: new Date().toISOString(),
      cashier: 'Prueba',
      customer: null,
      lines: [
        { productId: 'p1', barcode: '1', name: 'Inca Kola 500 ml', unitPriceCents: 250, quantity: 2, lineTotalCents: 500 },
        { productId: 'p2', barcode: '2', name: 'Queso fresco', unitPriceCents: 2400, quantity: 0.25, lineTotalCents: 600 },
      ],
      subtotalCents: 932,
      taxCents: 168,
      totalCents: 1100,
      payments: [{ method: 'efectivo', amountCents: 1100 }],
      status: 'completed',
    };
    const boleta = boletaFromSale(sale, { businessName: 'Bodega Prueba S.A.C.', address: 'Av. Prueba 123, Lima' });
    const signer = await webCryptoSigner(fs.readFileSync(`${dir}/key.pem`, 'utf8'), fs.readFileSync(`${dir}/cert.pem`, 'utf8'));
    const signed = await signUbl(boletaUbl(boleta), signer);
    fs.writeFileSync(`${dir}/${ublFileName(boleta)}.xml`, signed.xml);
    const r = await sendBill({ fileName: ublFileName(boleta), signedXml: signed.xml, credentials: betaCredentials(boleta.ruc), fetch, timeoutMs: 60_000 });
    fs.writeFileSync(`${dir}/resultado.json`, JSON.stringify({ ...r, cdrZipB64: undefined }, null, 2));
    expect(sunatResultText(r)).toMatch(/^Aceptada/);
  }, 90_000);
});
