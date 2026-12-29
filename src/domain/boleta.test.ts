import { describe, expect, it } from 'vitest';
import { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from '@zxing/library';
import { amountInWords, boletaCode, boletaFromSale, boletaPaper, numberInWords, sunatQrText, SUNAT_TEST_RUC, TEST_STAMP, type Boleta } from './boleta';
import { boletaFromHash, boletaFromWire, boletaLink, boletaToWire, fromBase64Url, isPrivateOrigin, toBase64Url, BOLETA_HASH } from './boletaLink';
import { isValidRUC } from './customer';
import { formatPEN } from './money';
import { qrMatrix, qrSvgPath, QR_QUIET } from './qr';
import type { Sale } from './types';

const sale = (over: Partial<Sale> = {}): Sale => ({
  id: 's1',
  number: 7,
  createdAt: '2026-12-25T14:03:00',
  cashier: 'Dueño',
  customer: null,
  lines: [
    { productId: 'p1', barcode: '775', name: 'Inca Kola 500 ml', unitPriceCents: 250, quantity: 2, lineTotalCents: 500 },
    { productId: 'p2', barcode: '200', name: 'Queso fresco', unitPriceCents: 2400, quantity: 0.25, lineTotalCents: 600, discount: { kind: 'amount', value: 100, cents: 100, reason: 'Oferta' } as never },
  ],
  subtotalCents: 847,
  taxCents: 153,
  totalCents: 1000,
  payments: [{ method: 'efectivo', amountCents: 1000 }],
  status: 'completed',
  ...over,
});
const settings = { businessName: 'Bodega Prueba', address: 'Av. Siempre Viva 123' };
const day = (iso: string) => iso.slice(0, 10);

describe('boleta: modelo', () => {
  it('usa el RUC de prueba de SUNAT, que pasa el dígito verificador', () => {
    expect(isValidRUC(SUNAT_TEST_RUC)).toBe(true);
    const b = boletaFromSale(sale(), settings);
    expect(b.ruc).toBe(SUNAT_TEST_RUC);
    expect(b.test).toBe(true);
    expect(boletaCode(b)).toBe('B001-00000007');
  });

  it('importe de línea con su descuento, kilos como KGM y cliente sin documento = varios', () => {
    const b = boletaFromSale(sale(), settings);
    expect(b.lines.map((l) => [l.unit, l.totalCents])).toEqual([['NIU', 500], ['KGM', 500]]);
    expect(b.customer).toBeNull();
    const conDni = boletaFromSale(sale({ customer: { docType: 'DNI', docNumber: '12345678', name: ' Ana ' } }), settings);
    expect(conDni.customer).toEqual({ docType: 'DNI', docNumber: '12345678', name: 'Ana' });
  });

  it('texto del QR de SUNAT: RUC|03|serie|número|IGV|total|fecha|tipo doc|número|', () => {
    expect(sunatQrText(boletaFromSale(sale(), settings), day)).toBe('20000000001|03|B001|00000007|1.53|10.00|2026-12-25|-|-|');
    const ruc = boletaFromSale(sale({ customer: { docType: 'RUC', docNumber: '20100190797' } }), settings);
    expect(sunatQrText(ruc, day)).toBe('20000000001|03|B001|00000007|1.53|10.00|2026-12-25|6|20100190797|');
  });

  it('papel: sello de prueba arriba, título, número, totales, monto en letras y QR', () => {
    const rows = boletaPaper(boletaFromSale(sale(), settings), day);
    expect(rows[0]).toEqual({ kind: 'stamp', text: TEST_STAMP });
    const texts = rows.map((r) => (r.kind === 'text' ? r.text : r.kind === 'pair' ? `${r.left}=${r.right}` : r.kind));
    expect(texts).toContain('BOLETA DE VENTA ELECTRÓNICA');
    expect(texts).toContain('B001-00000007');
    expect(texts).toContain('Cliente: varios');
    expect(texts).toContain('0.25 kg × Queso fresco');
    expect(texts).toContain(`TOTAL=${formatPEN(1000)}`);
    expect(texts).toContain('SON: DIEZ CON 00/100 SOLES');
    expect(texts).toContain('qr');
    const real = boletaPaper({ ...boletaFromSale(sale(), settings), test: false }, day);
    expect(real.some((r) => r.kind === 'stamp')).toBe(false);
  });
});

describe('monto en letras', () => {
  it.each([
    [0, 'CERO'],
    [1, 'UNO'],
    [16, 'DIECISÉIS'],
    [21, 'VEINTIUNO'],
    [31, 'TREINTA Y UNO'],
    [100, 'CIEN'],
    [101, 'CIENTO UNO'],
    [515, 'QUINIENTOS QUINCE'],
    [1000, 'MIL'],
    [1001, 'MIL UNO'],
    [21000, 'VEINTIÚN MIL'],
    [31500, 'TREINTA Y UN MIL QUINIENTOS'],
    [100000, 'CIEN MIL'],
    [1000000, 'UN MILLÓN'],
    [2001021, 'DOS MILLONES MIL VEINTIUNO'],
  ])('%i → %s', (n, words) => expect(numberInWords(n)).toBe(words));

  it('con céntimos', () => {
    expect(amountInWords(2094)).toBe('SON: VEINTE CON 94/100 SOLES');
    expect(amountInWords(116326)).toBe('SON: MIL CIENTO SESENTA Y TRES CON 26/100 SOLES');
    expect(amountInWords(5)).toBe('SON: CERO CON 05/100 SOLES');
  });
});

describe('enlace «llévate tu boleta»', () => {
  const b: Boleta = boletaFromSale(sale({ customer: { docType: 'DNI', docNumber: '12345678', name: 'Ana' } }), settings);

  it('ida y vuelta por el JSON y por el enlace comprimido', async () => {
    expect(boletaFromWire(boletaToWire(b))).toEqual(b);
    const link = await boletaLink(b, 'https://facturo.example.workers.dev/');
    expect(link.startsWith(`https://facturo.example.workers.dev/${BOLETA_HASH}`)).toBe(true);
    expect(await boletaFromHash(link.slice(link.indexOf('#')))).toEqual(b);
  });

  it('una venta de 30 productos entra en un enlace corto', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => ({ productId: `p${i}`, barcode: '7', name: `Producto de bodega número ${i}`, unitPriceCents: 350, quantity: 1, lineTotalCents: 350 }));
    const big = boletaFromSale(sale({ lines, subtotalCents: 8898, taxCents: 1602, totalCents: 10500 }), settings);
    const link = await boletaLink(big, 'https://x.dev');
    expect(link.length).toBeLessThan(1200);
  });

  it('rechaza enlaces rotos o tocados a mano', async () => {
    const w = JSON.parse(boletaToWire(b));
    expect(boletaFromWire(JSON.stringify({ ...w, T: w.T + 500 }))).toBeNull(); // el total no cuadra
    expect(boletaFromWire(JSON.stringify({ ...w, r: '123' }))).toBeNull();
    expect(boletaFromWire(JSON.stringify({ ...w, v: 2 }))).toBeNull();
    expect(boletaFromWire(JSON.stringify({ ...w, k: ['XX', '1'] }))).toBeNull();
    expect(boletaFromWire(JSON.stringify({ ...w, l: [] }))).toBeNull();
    expect(boletaFromWire(JSON.stringify({ ...w, n: 'a'.repeat(500) }))).toBeNull();
    expect(boletaFromWire('no es json')).toBeNull();
    expect(await boletaFromHash('#otra-cosa')).toBeNull();
    expect(await boletaFromHash(`${BOLETA_HASH}%%%`)).toBeNull();
    expect(await boletaFromHash(`${BOLETA_HASH}${toBase64Url(new Uint8Array([1, 2, 3]))}`)).toBeNull();
  });

  it('base64 para URL de ida y vuelta', () => {
    const bytes = new Uint8Array([0, 250, 251, 252, 253, 254, 255, 62, 63]);
    expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
    expect(toBase64Url(bytes)).not.toMatch(/[+/=]/);
  });

  it('avisa cuando el enlace solo abre en esta red', () => {
    expect(isPrivateOrigin('http://localhost:5173')).toBe(true);
    expect(isPrivateOrigin('https://192.168.1.20:5173')).toBe(true);
    expect(isPrivateOrigin('https://facturo.example.workers.dev')).toBe(false);
  });
});

describe('QR', () => {
  /** Dibuja la matriz como imagen y la lee con el lector de zxing: el QR que sale se puede escanear. */
  function decode(matrix: boolean[][], scale = 4): string {
    const size = (matrix.length + QR_QUIET * 2) * scale;
    const px = new Int32Array(size * size).fill(0xffffff);
    matrix.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (!dark) return;
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) px[((y + QR_QUIET) * scale + dy) * size + (x + QR_QUIET) * scale + dx] = 0;
      }),
    );
    return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(px, size, size)))).getText();
  }

  it('el QR de SUNAT se lee de vuelta igual', () => {
    const text = sunatQrText(boletaFromSale(sale(), settings), day);
    expect(decode(qrMatrix(text, 'M'))).toBe(text);
  });

  it('el QR del enlace (largo) también', async () => {
    const link = await boletaLink(boletaFromSale(sale(), settings), 'https://facturo.example.workers.dev');
    expect(decode(qrMatrix(link, 'L'))).toBe(link);
  });

  it('el trazo SVG junta los módulos seguidos', () => {
    expect(qrSvgPath([[true, true, false, true]], 0)).toBe('M0 0h2v1h-2zM3 0h1v1h-1z');
  });
});
