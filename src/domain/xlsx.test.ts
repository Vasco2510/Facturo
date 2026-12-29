import { describe, expect, it } from 'vitest';
import { parseProductXlsx } from './csvImport';
import { columnIndex, excelSerialToDate, formatExcelNumber, isDateFormatCode, parseSharedStrings, readXlsxTable } from './xlsx';

/** Arma un ZIP a mano: cada archivo almacenado tal cual o comprimido con deflate (CompressionStream). */
async function makeZip(files: Record<string, string>, deflate: boolean): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = enc.encode(text);
    const data = deflate
      ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
      : raw;
    const nameBytes = enc.encode(name);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, deflate ? 8 : 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, deflate ? 8 : 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    locals.push(local);
    central.push(cd);
    offset += local.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let p = 0;
  for (const part of [...locals, ...central, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

const WORKBOOK = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="Productos" sheetId="1" r:id="rId1"/><sheet name="Otra" sheetId="2" r:id="rId2"/></sheets></workbook>`;
const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/hoja_a.xml"/>
</Relationships>`;
const SHARED = `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="8" uniqueCount="8">
<si><t>codigo</t></si><si><t>nombre</t></si><si><t>precio</t></si><si><t>stock</t></si><si><t>categoria</t></si>
<si><t>Azúcar rubia 1 kg</t></si>
<si><r><rPr><b/></rPr><t xml:space="preserve">Café </t></r><r><t>&amp; té &quot;Ñandú&quot;</t></r><rPh><t>no</t></rPh></si>
<si><t>Panadería</t></si>
</sst>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>
<cellXfs count="3"><xf numFmtId="0" fontId="0"/><xf numFmtId="164" fontId="0"/><xf numFmtId="2" fontId="0"/></cellXfs>
</styleSheet>`;
// Fila 3 sin celda en B (vacía) y fila 4 con la celda C vacía (solo estilo). Fila 6 no existe (hueco).
const SHEET = `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:F7"/>
<sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="inlineStr"><is><t>fecha</t></is></c></row>
<row r="2"><c r="A2"><v>7750000000001</v></c><c r="B2" t="s"><v>5</v></c><c r="C2" s="2"><v>4.7999999999999998</v></c><c r="D2"><v>12</v></c><c r="E2" t="inlineStr"><is><t>Abarrotes</t></is></c><c r="F2" s="1"><v>46372</v></c></row>
<row r="3"><c r="A3" t="str"><f>"000"&amp;"123"</f><v>000123</v></c><c r="C3"><v>2.5</v></c><c r="D3"><v>1.25</v></c><c r="E3" t="s"><v>7</v></c></row>
<row r="4" spans="1:6"><c r="A4" t="s"><v>6</v></c><c r="B4" t="s"><v>6</v></c><c r="C4" s="2"/><c r="D4"><v>0</v></c></row>
<row r="5"/>
<row r="7"><c r="A7"><v>7750000000002</v></c><c r="B7" t="inlineStr"><is><t>Pingüino &lt;mini&gt;</t></is></c><c r="C7"><v>10</v></c></row>
</sheetData></worksheet>`;
const OTHER = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>no es esta</t></is></c></row></sheetData></worksheet>`;

const files = {
  '[Content_Types].xml': '<Types/>',
  'xl/workbook.xml': WORKBOOK,
  'xl/_rels/workbook.xml.rels': RELS,
  'xl/sharedStrings.xml': SHARED,
  'xl/styles.xml': STYLES,
  'xl/worksheets/hoja_a.xml': SHEET,
  'xl/worksheets/sheet1.xml': OTHER,
};

describe('leer Excel (.xlsx) sin paquetes', () => {
  for (const deflate of [false, true]) {
    it(`lee la primera hoja con textos, números, fechas, celdas vacías y tildes (${deflate ? 'comprimido' : 'almacenado'})`, async () => {
      const r = await readXlsxTable(await makeZip(files, deflate));
      if ('error' in r) throw new Error(r.error);
      expect(r.table).toEqual([
        ['codigo', 'nombre', 'precio', 'stock', 'categoria', 'fecha'],
        ['7750000000001', 'Azúcar rubia 1 kg', '4.8', '12', 'Abarrotes', '2026-12-16'],
        ['000123', '', '2.5', '1.25', 'Panadería'],
        ['Café & té "Ñandú"', 'Café & té "Ñandú"', '', '0'],
        [],
        [],
        ['7750000000002', 'Pingüino <mini>', '10'],
      ]);
    });
  }

  it('las filas van al mismo flujo de importación que el CSV', async () => {
    const r = await parseProductXlsx(await makeZip(files, true));
    if ('error' in r) throw new Error(r.error);
    expect(r.rows.map((x) => [x.line, x.barcode, x.name, x.priceCents, x.stock, x.category, x.errors])).toEqual([
      [2, '7750000000001', 'Azúcar rubia 1 kg', 480, 12, 'Abarrotes', []],
      [3, '000123', undefined, 250, 1.25, 'Panadería', []],
      [4, 'Café&té"Ñandú"', 'Café & té "Ñandú"', undefined, 0, undefined, []],
      [5, '7750000000002', 'Pingüino <mini>', 1000, undefined, undefined, []],
    ]);
  });

  it('sin .rels usa sheet1 y sin textos compartidos ni estilos también lee', async () => {
    const sheet = `<worksheet><sheetData><row><c t="inlineStr"><is><t>codigo</t></is></c><c t="inlineStr"><is><t>precio</t></is></c></row><row><c><v>1</v></c><c><v>3</v></c></row></sheetData></worksheet>`;
    const r = await readXlsxTable(await makeZip({ 'xl/workbook.xml': '<workbook><sheets><sheet name="A" sheetId="1"/></sheets></workbook>', 'xl/worksheets/sheet1.xml': sheet }, false));
    expect(r).toEqual({ table: [['codigo', 'precio'], ['1', '3']] });
  });

  it('avisa en español si no es un .xlsx', async () => {
    const notZip = await readXlsxTable(new TextEncoder().encode('codigo;nombre\n1;a'));
    expect('error' in notZip && notZip.error).toMatch(/no es un Excel \(\.xlsx\) válido/);
    const xls = await readXlsxTable(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]));
    expect('error' in xls && xls.error).toMatch(/Excel antiguo \(\.xls\)/);
    const noBook = await readXlsxTable(await makeZip({ 'a.txt': 'hola' }, false));
    expect('error' in noBook && noBook.error).toMatch(/no es un Excel/);
    const broken = await makeZip(files, true);
    broken.fill(0, 40, 200); // datos comprimidos dañados
    const bad = await readXlsxTable(broken);
    expect('error' in bad).toBe(true);
  });

  it('piezas sueltas: columnas, números, fechas y textos con formato', () => {
    expect([columnIndex('A'), columnIndex('Z'), columnIndex('AA'), columnIndex('AB')]).toEqual([0, 25, 26, 27]);
    expect(formatExcelNumber('4.7999999999999998')).toBe('4.8');
    expect(formatExcelNumber('0.1')).toBe('0.1');
    expect(formatExcelNumber('7750000000001')).toBe('7750000000001');
    expect(formatExcelNumber('1E+3')).toBe('1000');
    expect(excelSerialToDate(1)).toBe('1900-01-01');
    expect(excelSerialToDate(61)).toBe('1900-03-01');
    expect(excelSerialToDate(45658.5)).toBe('2025-01-01 12:00');
    expect(excelSerialToDate(0, true)).toBe('1904-01-01');
    expect(isDateFormatCode('dd/mm/yyyy')).toBe(true);
    expect(isDateFormatCode('[$S/-280A] #,##0.00')).toBe(false);
    expect(isDateFormatCode('"Día" 0')).toBe(false);
    expect(isDateFormatCode('General')).toBe(false);
    expect(parseSharedStrings('<sst><si><t/></si><si><t>a_x000D_b</t></si><si><t>&#241;&#xE1;</t></si></sst>')).toEqual(['', 'a\rb', 'ñá']);
  });
});
