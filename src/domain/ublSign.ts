import { UBL_NS } from './ublBoleta';

/**
 * Firma XMLDSig del XML UBL de la boleta (bloque 251, fase 2): firma «enveloped» dentro de `ext:ExtensionContent`,
 * como la pide SUNAT (C14N 1.0 inclusiva, SHA-256, RSA-SHA256, certificado X.509 en `KeyInfo`, `Id="SignatureSP"`).
 *
 * Sin paquetes de XML: `boletaUbl` ya escribe su forma canónica (atributos ordenados, sin espacios entre etiquetas,
 * elementos vacíos abiertos y cerrados, solo `&`, `<`, `>` y `"` escapados), así que el resumen se calcula sobre el
 * mismo texto. La clave privada nunca pasa por aquí como texto en el navegador: `signUbl` recibe una función que
 * firma (en el servidor, con WebCrypto y la clave guardada como secreto); estas piezas son puras y se prueban solas.
 */

export const DSIG = {
  c14n: 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
  enveloped: 'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
  sha256: 'http://www.w3.org/2001/04/xmlenc#sha256',
  rsaSha256: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
} as const;

export const SIGNATURE_ID = 'SignatureSP';
const EMPTY_SLOT = '<ext:ExtensionContent></ext:ExtensionContent>';

/** Firma con la clave del emisor: recibe los bytes de `SignedInfo` canónico y devuelve la firma RSA-SHA256. */
export interface UblSigner {
  sign(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
  /** Certificado X.509 en DER, en base64 (sin cabeceras PEM). */
  certificateB64: string;
}

export interface SignedUbl {
  xml: string;
  /** DigestValue (base64): el «valor resumen» que va en el QR. */
  digestValue: string;
  signatureValue: string;
}

const utf8 = (t: string) => new TextEncoder().encode(t);

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Contenido base64 de un PEM («-----BEGIN …-----»), o null si no tiene esa etiqueta. */
export function pemBody(pem: string, label: string): string | null {
  const m = pem.match(new RegExp(`-----BEGIN ${label}-----([\\s\\S]*?)-----END ${label}-----`));
  return m ? m[1].replace(/\s+/g, '') : null;
}

/** El documento sin la declaración XML: es lo que se canonicaliza (C14N quita la declaración). */
export function documentElement(xml: string): string {
  return xml.replace(/^\uFEFF?<\?xml[^?]*\?>\s*/, '');
}

const rootNamespaces = () =>
  `xmlns="${UBL_NS.invoice}" xmlns:cac="${UBL_NS.cac}" xmlns:cbc="${UBL_NS.cbc}" xmlns:ds="${UBL_NS.ds}" xmlns:ext="${UBL_NS.ext}"`;

/**
 * `SignedInfo`. Con `canonical` lleva las declaraciones de espacio de nombres que hereda de `Invoice`: así lo deja la
 * C14N inclusiva al canonicalizarlo aparte, y es lo que se firma; dentro del documento va sin ellas.
 */
export function signedInfoXml(digestValue: string, canonical: boolean): string {
  return (
    `<ds:SignedInfo${canonical ? ' ' + rootNamespaces() : ''}>` +
    `<ds:CanonicalizationMethod Algorithm="${DSIG.c14n}"></ds:CanonicalizationMethod>` +
    `<ds:SignatureMethod Algorithm="${DSIG.rsaSha256}"></ds:SignatureMethod>` +
    `<ds:Reference URI=""><ds:Transforms><ds:Transform Algorithm="${DSIG.enveloped}"></ds:Transform></ds:Transforms>` +
    `<ds:DigestMethod Algorithm="${DSIG.sha256}"></ds:DigestMethod><ds:DigestValue>${digestValue}</ds:DigestValue></ds:Reference>` +
    '</ds:SignedInfo>'
  );
}

export async function sha256B64(text: string): Promise<string> {
  return bytesToBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(text))));
}

/** Por qué este XML no se puede firmar (no salió de `boletaUbl`, ya está firmado…), o null. */
export function unsignableReason(xml: string): string | null {
  const doc = documentElement(xml);
  if (!doc.startsWith(`<Invoice ${rootNamespaces()}>`)) return 'No es el XML de una boleta de Facturo';
  if (doc.includes('<ds:Signature')) return 'El XML ya está firmado';
  if (doc.split(EMPTY_SLOT).length !== 2) return 'Falta el espacio de la firma (ext:ExtensionContent)';
  if (/>\s+</.test(doc) || /\/>/.test(doc)) return 'El XML no está en forma canónica';
  return null;
}

export async function signUbl(xml: string, signer: UblSigner): Promise<SignedUbl> {
  const problem = unsignableReason(xml);
  if (problem) throw new Error(problem);
  const doc = documentElement(xml);
  const digestValue = await sha256B64(doc);
  const signature = new Uint8Array(await signer.sign(utf8(signedInfoXml(digestValue, true))));
  const signatureValue = bytesToBase64(signature);
  const block =
    `<ext:ExtensionContent><ds:Signature Id="${SIGNATURE_ID}">${signedInfoXml(digestValue, false)}` +
    `<ds:SignatureValue>${signatureValue}</ds:SignatureValue>` +
    `<ds:KeyInfo><ds:X509Data><ds:X509Certificate>${signer.certificateB64.replace(/\s+/g, '')}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>` +
    '</ds:Signature></ext:ExtensionContent>';
  const declaration = xml.slice(0, xml.length - doc.length);
  return { xml: declaration + doc.replace(EMPTY_SLOT, block), digestValue, signatureValue };
}

/**
 * Comprueba una firma hecha por `signUbl` (antes de enviar a SUNAT, y en las pruebas): quita la firma (transformación
 * enveloped), recalcula el resumen y verifica `SignatureValue` con la clave pública. No es un validador XMLDSig general.
 */
export async function verifySignedUbl(xml: string, publicKey: CryptoKey): Promise<string | null> {
  const doc = documentElement(xml);
  const m = doc.match(/<ext:ExtensionContent><ds:Signature Id="[^"]*">([\s\S]*?)<\/ds:Signature><\/ext:ExtensionContent>/);
  if (!m) return 'No tiene firma';
  const digest = m[1].match(/<ds:DigestValue>([^<]+)<\/ds:DigestValue>/)?.[1];
  const value = m[1].match(/<ds:SignatureValue>([^<]+)<\/ds:SignatureValue>/)?.[1];
  if (!digest || !value) return 'Firma incompleta';
  if ((await sha256B64(doc.replace(m[0], EMPTY_SLOT))) !== digest) return 'El documento cambió después de firmarlo';
  if (!m[1].startsWith(signedInfoXml(digest, false))) return 'SignedInfo no es el esperado';
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, base64ToBytes(value), utf8(signedInfoXml(digest, true)));
  return ok ? null : 'La firma no corresponde a la clave';
}

/** Firmante con WebCrypto a partir de la clave privada PKCS#8 en PEM y el certificado en PEM (en el servidor). */
export async function webCryptoSigner(privateKeyPem: string, certificatePem: string): Promise<UblSigner> {
  const key = pemBody(privateKeyPem, 'PRIVATE KEY');
  const cert = pemBody(certificatePem, 'CERTIFICATE');
  if (!key) throw new Error('La clave privada debe ser PKCS#8 («BEGIN PRIVATE KEY»)');
  if (!cert) throw new Error('Falta el certificado («BEGIN CERTIFICATE»)');
  const cryptoKey = await crypto.subtle.importKey('pkcs8', base64ToBytes(key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return {
    certificateB64: cert,
    sign: async (data) => new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, data)),
  };
}
