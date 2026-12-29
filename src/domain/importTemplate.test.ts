import { describe, expect, it } from 'vitest';
import { parseCsvRows, parseProductCsv, parseProductXlsx } from './csvImport';
import { planImport } from './importPlan';
import { TEMPLATE_COLUMNS, TEMPLATE_NOTE, templateCsv, templateXlsx } from './importTemplate';
import { readXlsxTable, readZipDirectory } from './xlsx';
import { crc32, storedZip } from './zipWrite';

const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const allAccess = { prices: true, stock: true, receive: true };

describe('crc32 y storedZip', () => {
  it('calcula el CRC-32 de ZIP', () => {
    expect(crc32(new Uint8Array())).toBe(0);
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new TextEncoder().encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });

  it('arma un ZIP almacenado que se vuelve a leer, con su CRC en cada entrada', () => {
    const zip = storedZip([['a.txt', 'hola ñandú'], ['carpeta/b.bin', new Uint8Array([0, 1, 2, 255])]]);
    const dir = readZipDirectory(zip);
    expect([...dir.keys()]).toEqual(['a.txt', 'carpeta/b.bin']);
    const a = dir.get('a.txt')!;
    expect(a.method).toBe(0);
    const bytes = zip.subarray(a.offset, a.offset + a.compSize);
    expect(new TextDecoder().decode(bytes)).toBe('hola ñandú');
    // El CRC del encabezado local (posición 14) coincide con el contenido.
    expect(u32(zip, 14)).toBe(crc32(bytes));
    const b = dir.get('carpeta/b.bin')!;
    expect([...zip.subarray(b.offset, b.offset + b.size)]).toEqual([0, 1, 2, 255]);
  });

  it('da siempre los mismos bytes', () => {
    expect(storedZip([['x', 'y']])).toEqual(storedZip([['x', 'y']]));
  });
});

describe('plantilla de importación', () => {
  const keys = TEMPLATE_COLUMNS.map((c) => c.key);

  it('tiene todas las columnas que lee la importación, con ayuda y ejemplo', () => {
    expect(keys).toEqual(['codigo', 'nombre', 'precio', 'stock', 'categoria', 'costo', 'minimo']);
    for (const c of TEMPLATE_COLUMNS) {
      expect(c.help.length).toBeGreaterThan(10);
      expect(c.example).not.toBe('');
    }
  });

  it('el CSV se vuelve a leer sin errores y la fila de ejemplo crea un producto', () => {
    const csv = templateCsv();
    expect(csv.startsWith('﻿')).toBe(true);
    expect(parseCsvRows(csv)[0]).toEqual(keys);
    const r = parseProductCsv(csv);
    if ('error' in r) throw new Error(r.error);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ line: 2, barcode: '7750000000001', name: 'Arroz extra 1 kg (ejemplo)', priceCents: 480, stock: 20, category: 'Abarrotes', costCents: 390, minStock: 5, errors: [] });
    const plan = planImport(r.rows, [], 'conteo', allAccess);
    expect(plan.counts).toMatchObject({ nuevo: 1, error: 0 });
  });

  it('el .xlsx es un ZIP almacenado y readXlsxTable lee la hoja Productos igual que el CSV', async () => {
    const xlsx = templateXlsx();
    const dir = readZipDirectory(xlsx);
    for (const name of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/styles.xml']) {
      expect(dir.get(name)?.method).toBe(0);
    }
    const t = await readXlsxTable(xlsx);
    if ('error' in t) throw new Error(t.error);
    expect(t.table).toEqual(parseCsvRows(templateCsv()).map((row) => row.map((c) => (/^\d+\.\d*0$/.test(c) ? String(Number(c)) : c))));
    expect(t.table[1][0]).toBe('7750000000001'); // el código no se vuelve 7.75E+12

    const r = await parseProductXlsx(xlsx);
    if ('error' in r) throw new Error(r.error);
    expect(r.rows[0]).toMatchObject({ barcode: '7750000000001', priceCents: 480, stock: 20, costCents: 390, minStock: 5, errors: [] });
    const fromCsv = parseProductCsv(templateCsv());
    if ('error' in fromCsv) throw new Error(fromCsv.error);
    expect(r.rows).toEqual(fromCsv.rows);
  });

  it('cada entrada del .xlsx lleva un CRC correcto y la hoja Ayuda explica cada columna', () => {
    const xlsx = templateXlsx();
    const dir = readZipDirectory(xlsx);
    let p = 0;
    let n = 0;
    while (u32(xlsx, p) === 0x04034b50) {
      const size = u32(xlsx, p + 18);
      const nameLen = xlsx[p + 26] | (xlsx[p + 27] << 8);
      const data = xlsx.subarray(p + 30 + nameLen, p + 30 + nameLen + size);
      expect(u32(xlsx, p + 14)).toBe(crc32(data));
      p += 30 + nameLen + size;
      n++;
    }
    expect(n).toBe(dir.size);
    const e = dir.get('xl/worksheets/sheet2.xml')!;
    const help = new TextDecoder().decode(xlsx.subarray(e.offset, e.offset + e.size));
    for (const c of TEMPLATE_COLUMNS) expect(help).toContain(c.help.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'));
    expect(help).toContain(TEMPLATE_NOTE);
    const wb = dir.get('xl/workbook.xml')!;
    expect(new TextDecoder().decode(xlsx.subarray(wb.offset, wb.offset + wb.size))).toMatch(/<sheet name="Productos"[^>]*\/><sheet name="Ayuda"/);
  });
});
