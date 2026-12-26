import { describe, expect, it } from 'vitest';
import { boletaFromSale, sunatQrText } from './boleta';
import type { Sale } from './types';
import { boletaUbl } from './ublBoleta';
import { documentElement, pemBody, signedInfoXml, signUbl, unsignableReason, verifySignedUbl, webCryptoSigner, type UblSigner } from './ublSign';

const sale: Sale = {
  id: 's1',
  number: 7,
  createdAt: '2026-12-25T14:03:09',
  cashier: 'Dueño',
  customer: null,
  lines: [{ productId: 'p1', barcode: '1', name: 'Inca Kola 500 ml', unitPriceCents: 250, quantity: 2, lineTotalCents: 500 }],
  subtotalCents: 424,
  taxCents: 76,
  totalCents: 500,
  payments: [{ method: 'efectivo', amountCents: 500 }],
  status: 'completed',
};
const boleta = boletaFromSale(sale, { businessName: 'Bodega Prueba S.A.C.', address: 'Av. Siempre Viva 123' });

async function testSigner(): Promise<{ signer: UblSigner; publicKey: CryptoKey }> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  return {
    publicKey: pair.publicKey,
    signer: {
      certificateB64: 'MIIBcertificadoDePrueba',
      sign: async (d) => new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, d)),
    },
  };
}

describe('firma XMLDSig de la boleta (bloque 251, fase 2)', () => {
  const xml = boletaUbl(boleta);

  it('el XML de boletaUbl ya está en forma canónica y se puede firmar', () => {
    expect(unsignableReason(xml)).toBeNull();
    expect(unsignableReason('<Invoice/>')).toBe('No es el XML de una boleta de Facturo');
    expect(unsignableReason(xml.replace('<cbc:ID>', '<cbc:ID/>\n<cbc:ID>'))).toBe('El XML no está en forma canónica');
  });

  it('firma dentro de ext:ExtensionContent y la firma se comprueba', async () => {
    const { signer, publicKey } = await testSigner();
    const signed = await signUbl(xml, signer);
    expect(signed.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<Invoice ')).toBe(true);
    expect(signed.xml).toContain('<ext:ExtensionContent><ds:Signature Id="SignatureSP"><ds:SignedInfo><ds:CanonicalizationMethod');
    expect(signed.xml).toContain('<ds:X509Certificate>MIIBcertificadoDePrueba</ds:X509Certificate>');
    expect(signed.digestValue).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(await verifySignedUbl(signed.xml, publicKey)).toBeNull();
    await expect(signUbl(signed.xml, signer)).rejects.toThrow('ya está firmado');
  });

  it('cualquier cambio después de firmar se detecta', async () => {
    const { signer, publicKey } = await testSigner();
    const signed = await signUbl(xml, signer);
    expect(await verifySignedUbl(signed.xml.replace('>5.00<', '>4.00<'), publicKey)).toBe('El documento cambió después de firmarlo');
    const other = await testSigner();
    expect(await verifySignedUbl(signed.xml, other.publicKey)).toBe('La firma no corresponde a la clave');
    expect(await verifySignedUbl(xml, publicKey)).toBe('No tiene firma');
  });

  it('SignedInfo canónico lleva los espacios de nombres que hereda de Invoice; el incrustado no', () => {
    const canon = signedInfoXml('X', true);
    expect(canon.startsWith('<ds:SignedInfo xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac=')).toBe(true);
    expect(signedInfoXml('X', false).startsWith('<ds:SignedInfo><ds:CanonicalizationMethod')).toBe(true);
    expect(documentElement(xml).startsWith('<Invoice ')).toBe(true);
  });

  it('el valor resumen va al QR de SUNAT', async () => {
    const { signer } = await testSigner();
    const { digestValue } = await signUbl(xml, signer);
    const qr = sunatQrText(boleta, () => '2026-12-25', digestValue);
    expect(qr).toBe(`20000000001|03|B001|00000007|0.76|5.00|2026-12-25|-|-|${digestValue}|`);
    expect(sunatQrText(boleta, () => '2026-12-25')).toBe('20000000001|03|B001|00000007|0.76|5.00|2026-12-25|-|-|');
  });

  it('webCryptoSigner pide la clave en PKCS#8 y el certificado en PEM', async () => {
    expect(pemBody('-----BEGIN CERTIFICATE-----\nAB\nCD\n-----END CERTIFICATE-----', 'CERTIFICATE')).toBe('ABCD');
    await expect(webCryptoSigner('-----BEGIN RSA PRIVATE KEY-----x-----END RSA PRIVATE KEY-----', '')).rejects.toThrow('PKCS#8');
  });
});

// Muestra para un validador independiente (Java javax.xml.crypto, lxml): UBL_MUESTRA_DIR=<carpeta con key.pem y
// cert.pem> npx vitest run src/domain/ublSign.test.ts → escribe firmada.xml en esa carpeta. Nunca con un certificado real.
const nodeFs = 'node:fs';
describe('muestra firmada (solo con UBL_MUESTRA_DIR)', () => {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  it.skipIf(!env.UBL_MUESTRA_DIR)('escribe firmada.xml con la clave de prueba de la carpeta', async () => {
    const fs: { readFileSync(f: string, e: string): string; writeFileSync(f: string, s: string): void } = await import(/* @vite-ignore */ nodeFs);
    const dir = env.UBL_MUESTRA_DIR!;
    const signer = await webCryptoSigner(fs.readFileSync(`${dir}/key.pem`, 'utf8'), fs.readFileSync(`${dir}/cert.pem`, 'utf8'));
    const signed = await signUbl(boletaUbl(boleta), signer);
    fs.writeFileSync(`${dir}/firmada.xml`, signed.xml);
    expect(signed.xml).toContain('<ds:X509Certificate>MII');
  });
});
