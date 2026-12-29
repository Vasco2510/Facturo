/**
 * Lector de Excel (.xlsx) sin paquetes (bloque 115).
 *
 * Un .xlsx es un ZIP con archivos XML. Aquí se lee el ZIP a mano (directorio central + entradas almacenadas o
 * comprimidas con deflate, que se abren con `DecompressionStream('deflate-raw')`, disponible en navegadores
 * modernos y en Node 22) y del XML solo lo necesario con expresiones acotadas: el libro (cuál es la primera hoja),
 * los textos compartidos, los estilos (para saber qué números son fechas) y la hoja. El resultado es una tabla de
 * textos (filas de celdas), la misma que arma el lector de CSV, para pasarla a `parseProductTable`.
 */

/** Tope de lo que se descomprime por archivo interno (evita archivos «bomba»). */
const MAX_ENTRY_BYTES = 30_000_000;
/** Tope de columnas que se leen por fila (una hoja con una celda en la columna XFD no arma filas enormes). */
const MAX_COLS = 200;

const NOT_XLSX = 'El archivo no es un Excel (.xlsx) válido. En Excel: Guardar como › Libro de Excel (.xlsx) o CSV.';

export class XlsxError extends Error {}

interface ZipEntry {
  method: number;
  compSize: number;
  size: number;
  offset: number;
}

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

/** Lee el directorio central del ZIP: nombre → dónde está y cómo viene comprimido. */
export function readZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new XlsxError(NOT_XLSX);
  const count = u16(bytes, eocd + 10);
  let p = u32(bytes, eocd + 16);
  const names = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new XlsxError(NOT_XLSX);
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const compSize = u32(bytes, p + 20);
    const size = u32(bytes, p + 24);
    const nameLen = u16(bytes, p + 28);
    const extraLen = u16(bytes, p + 30);
    const commentLen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    const name = names.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new XlsxError('El Excel tiene contraseña: quítala (o guárdalo como CSV) y vuelve a intentarlo.');
    if (compSize === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new XlsxError('El Excel es demasiado grande para leerlo aquí. Guárdalo como CSV.');
    if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new XlsxError(NOT_XLSX);
    const offset = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    entries.set(name.replace(/\\/g, '/'), { method, compSize, size, offset });
  }
  return entries;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new XlsxError('Este navegador no puede abrir .xlsx. Actualízalo o guarda el archivo como CSV.');
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Devuelve el contenido de un archivo dentro del ZIP (o null si no está). */
async function readEntry(bytes: Uint8Array, dir: Map<string, ZipEntry>, name: string): Promise<Uint8Array | null> {
  const e = dir.get(name);
  if (!e) return null;
  if (e.size > MAX_ENTRY_BYTES) throw new XlsxError('El Excel es demasiado grande para leerlo aquí. Guárdalo como CSV.');
  const raw = bytes.subarray(e.offset, e.offset + e.compSize);
  if (raw.length < e.compSize) throw new XlsxError(NOT_XLSX);
  if (e.method === 0) return raw;
  if (e.method !== 8) throw new XlsxError(NOT_XLSX);
  try {
    const out = await inflateRaw(raw);
    if (out.length > MAX_ENTRY_BYTES) throw new XlsxError('El Excel es demasiado grande para leerlo aquí. Guárdalo como CSV.');
    return out;
  } catch (err) {
    if (err instanceof XlsxError) throw err;
    throw new XlsxError(NOT_XLSX);
  }
}

async function readText(bytes: Uint8Array, dir: Map<string, ZipEntry>, name: string): Promise<string | null> {
  const b = await readEntry(bytes, dir, name);
  return b ? new TextDecoder().decode(b) : null;
}

/** Quita el escape de XML (`&amp;`, `&#241;`…) y el de Excel para caracteres de control (`_x000D_`). */
export function decodeXml(s: string): string {
  return s
    .replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|(lt|gt|amp|quot|apos));/g, (_m, dec: string, hex: string, name: string) => {
      if (dec) return String.fromCodePoint(Number(dec));
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[name as 'lt'];
    })
    .replace(/_x([0-9a-fA-F]{4})_/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** Atributo de una etiqueta (`<c r="A1" t="s">` → attr(tag, 'r') = 'A1'). */
function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decodeXml(m[2] ?? m[3]) : undefined;
}

/** Junta el texto de todas las `<t>` de un bloque (texto con formato = varias partes), sin la guía fonética. */
function textOf(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of clean.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += decodeXml(m[1] ?? '');
  return out;
}

/** Textos compartidos (sharedStrings.xml), en orden. */
export function parseSharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => textOf(m[1] ?? ''));
}

/** Formatos de número que Excel trae de fábrica y son fechas u horas. */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** ¿El código de formato es de fecha u hora? (sin lo que va entre comillas ni entre corchetes como `[$S/-280A]`). */
export function isDateFormatCode(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
  return /[dmyhs]/i.test(bare) && !/^general$/i.test(bare.trim());
}

/** Para cada estilo de celda (índice `s`), si muestra una fecha. */
export function parseDateStyles(xml: string): boolean[] {
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(/<numFmt\b[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode') ?? '');
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  return [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    const code = custom.get(id);
    return code != null ? isDateFormatCode(code) : BUILTIN_DATE_FORMATS.has(id);
  });
}

/** Número de serie de Excel → «AAAA-MM-DD» (o «AAAA-MM-DD HH:MM» si trae hora). */
export function excelSerialToDate(serial: number, date1904 = false): string {
  // Excel cuenta desde 1900-01-01 = 1 y cree que 1900 fue bisiesto: desde el 61 basta con partir del 1899-12-30.
  const days = date1904 ? serial + 1462 : serial < 61 ? serial + 1 : serial;
  const ms = Math.round((days - 25569) * 86_400_000 / 60_000) * 60_000; // 25569 = 1970-01-01, redondeado al minuto
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  const day = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  const h = d.getUTCHours();
  const min = d.getUTCMinutes();
  return h || min ? `${day} ${p(h)}:${p(min)}` : day;
}

/** Número tal como se escribió (quita el ruido de coma flotante: 4.7999999999999998 → «4.8»). */
export function formatExcelNumber(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return v.trim();
  const clean = Number(n.toPrecision(15));
  return Number.isInteger(clean) && Math.abs(clean) < 1e21 ? BigInt(clean).toString() : String(clean);
}

/** «A» → 0, «Z» → 25, «AA» → 26. */
export function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Lee una hoja (sheetN.xml) como tabla de textos. Las celdas que faltan quedan como ''. */
export function parseSheet(xml: string, shared: string[], dateStyles: boolean[] = [], date1904 = false): string[][] {
  const data = /<sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/sheetData>)/.exec(xml)?.[1] ?? '';
  const table: string[][] = [];
  let nextRow = 0;
  for (const rm of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = attr(rm[0].slice(0, rm[0].indexOf('>') + 1), 'r');
    const rowIdx = r ? Number(r) - 1 : nextRow;
    nextRow = rowIdx + 1;
    const cells: string[] = [];
    let nextCol = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = `<c${cm[1]}>`;
      const ref = attr(tag, 'r');
      const col = ref ? columnIndex(/^[A-Za-z]+/.exec(ref)?.[0] ?? 'A') : nextCol;
      nextCol = col + 1;
      if (col >= MAX_COLS) continue;
      const body = cm[2] ?? '';
      const type = attr(tag, 't') ?? 'n';
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text = '';
      if (type === 'inlineStr') text = textOf(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '');
      else if (v == null) text = '';
      else if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'str' || type === 'e') text = decodeXml(v);
      else if (type === 'b') text = v.trim() === '1' ? 'VERDADERO' : 'FALSO';
      else if (type === 'd') text = decodeXml(v).trim();
      else {
        const s = Number(attr(tag, 's') ?? 0);
        const n = Number(v);
        text = dateStyles[s] && Number.isFinite(n) ? excelSerialToDate(n, date1904) : formatExcelNumber(decodeXml(v));
      }
      while (cells.length < col) cells.push('');
      cells[col] = text;
    }
    while (table.length < rowIdx) table.push([]);
    table[rowIdx] = cells;
  }
  return table;
}

/** Une una ruta relativa del .rels con la carpeta del libro (`worksheets/sheet1.xml` → `xl/worksheets/sheet1.xml`). */
function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').filter(Boolean);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg) parts.push(seg);
  }
  return parts.join('/');
}

/**
 * Lee la primera hoja de un .xlsx y la devuelve como tabla de textos: textos compartidos y en línea, números
 * (sin ruido de decimales), fechas (AAAA-MM-DD) y celdas vacías como ''.
 */
export async function readXlsxTable(input: Uint8Array | ArrayBuffer): Promise<{ table: string[][] } | { error: string }> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length >= 4 && u32(bytes, 0) === 0xe011cfd0) {
    return { error: 'Es un Excel antiguo (.xls). Ábrelo en Excel y guárdalo como .xlsx o como CSV.' };
  }
  try {
    const dir = readZipDirectory(bytes);
    const workbook = await readText(bytes, dir, 'xl/workbook.xml');
    if (workbook == null) return { error: NOT_XLSX };
    const date1904 = /<workbookPr\b[^>]*\sdate1904\s*=\s*["'](?:1|true)["']/.test(workbook);
    let sheetPath = 'xl/worksheets/sheet1.xml';
    const firstSheet = /<sheet\b[^>]*>/.exec(workbook)?.[0];
    const relId = firstSheet ? attr(firstSheet, 'r:id') : undefined;
    const rels = await readText(bytes, dir, 'xl/_rels/workbook.xml.rels');
    if (relId && rels) {
      for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
        if (attr(m[0], 'Id') === relId) {
          const target = attr(m[0], 'Target');
          if (target) sheetPath = resolvePath('xl', target);
        }
      }
    }
    const sheet = await readText(bytes, dir, sheetPath);
    if (sheet == null) return { error: 'El Excel no tiene hojas con datos.' };
    const sharedXml = await readText(bytes, dir, 'xl/sharedStrings.xml');
    const stylesXml = await readText(bytes, dir, 'xl/styles.xml');
    const table = parseSheet(sheet, sharedXml ? parseSharedStrings(sharedXml) : [], stylesXml ? parseDateStyles(stylesXml) : [], date1904);
    return { table };
  } catch (err) {
    if (err instanceof XlsxError) return { error: err.message };
    return { error: NOT_XLSX };
  }
}
