import { BOM } from './csv';
import { storedZip } from './zipWrite';

/**
 * Plantilla de importación (bloque 116): las columnas que lee `parseProductTable`, una fila de ejemplo y una ayuda
 * corta de cada columna. Se descarga en CSV o en Excel (.xlsx armado a mano: ZIP sin compresión con `storedZip`).
 * En el .xlsx la primera hoja («Productos») es la que se importa y la segunda («Ayuda») explica cada columna;
 * el CSV solo trae el encabezado y el ejemplo (la ayuda se ve en la pantalla).
 */

export interface TemplateColumn {
  /** Nombre de la columna tal como la lee la importación. */
  key: 'codigo' | 'nombre' | 'precio' | 'stock' | 'categoria' | 'costo' | 'minimo';
  /** Valor de la fila de ejemplo. */
  example: string;
  /** ¿En el Excel va como número? (el código va como texto para que no se vuelva 7.75E+12). */
  numeric: boolean;
  /** Ayuda corta: qué poner. */
  help: string;
}

export const TEMPLATE_COLUMNS: TemplateColumn[] = [
  { key: 'codigo', example: '7750000000001', numeric: false, help: 'Obligatoria. Código de barras o código interno. Si ya existe se actualiza ese producto; si no, se crea.' },
  { key: 'nombre', example: 'Arroz extra 1 kg (ejemplo)', numeric: false, help: 'Nombre que se ve en la caja (máx. 80 letras). Obligatorio al crear.' },
  { key: 'precio', example: '4.80', numeric: true, help: 'Precio de venta en soles, con punto o coma decimal (4.80). Obligatorio al crear.' },
  { key: 'stock', example: '20', numeric: true, help: 'Cantidad. Al crear es el stock inicial; si ya existe, «es lo que hay» o «llegó» según lo que elijas al importar.' },
  { key: 'categoria', example: 'Abarrotes', numeric: false, help: 'Opcional. Agrupa los productos en Vitrina y en los reportes.' },
  { key: 'costo', example: '3.90', numeric: true, help: 'Opcional. Lo que te cuesta en soles; sirve para el margen.' },
  { key: 'minimo', example: '5', numeric: true, help: 'Opcional. Stock mínimo: por debajo, el producto sale «por reponer».' },
];

/** Aviso general de la plantilla (va en la hoja Ayuda y en la pantalla). */
export const TEMPLATE_NOTE = 'Borra la fila de ejemplo y escribe un producto por fila. Una celda vacía deja el dato como está. Puedes quitar las columnas que no uses, menos codigo. Opcionales de la ficha: marca, contenido, unidades_caja, igv (gravado, exonerado o inafecto), perecible (si o no), vida_util_dias, ubicacion, stock_maximo, alias (separados por |), unidad_sunat y nota.';

export const TEMPLATE_CSV_NAME = 'plantilla-productos.csv';
export const TEMPLATE_XLSX_NAME = 'plantilla-productos.xlsx';
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Plantilla en CSV con `;` (lo que abre bien Excel en español) y BOM para las tildes. */
export function templateCsv(): string {
  const line = (cells: string[]) => cells.join(';') + '\r\n';
  return BOM + line(TEMPLATE_COLUMNS.map((c) => c.key)) + line(TEMPLATE_COLUMNS.map((c) => c.example));
}

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colLetter = (i: number) => String.fromCharCode(65 + i); // basta para pocas columnas (A–Z)

type Cell = { text: string; numeric?: boolean; style?: number };

/** Estilos: 0 normal, 1 encabezado en negrita, 2 texto («@», para el código). */
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function sheetXml(rows: Cell[][], widths: number[]): string {
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const body = rows
    .map((cells, r) => {
      const cs = cells
        .map((c, i) => {
          const ref = `${colLetter(i)}${r + 1}`;
          const s = c.style ? ` s="${c.style}"` : '';
          return c.numeric
            ? `<c r="${ref}"${s}><v>${xmlEscape(c.text)}</v></c>`
            : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(c.text)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cs}</row>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
}

/** Plantilla en Excel (.xlsx): hoja «Productos» (encabezado + ejemplo) y hoja «Ayuda». */
export function templateXlsx(): Uint8Array {
  const products: Cell[][] = [
    TEMPLATE_COLUMNS.map((c) => ({ text: c.key, style: 1 })),
    TEMPLATE_COLUMNS.map((c) => ({ text: c.numeric ? String(Number(c.example)) : c.example, numeric: c.numeric, style: c.key === 'codigo' ? 2 : 0 })),
  ];
  const help: Cell[][] = [
    [{ text: 'Columna', style: 1 }, { text: 'Qué poner', style: 1 }, { text: 'Ejemplo', style: 1 }],
    ...TEMPLATE_COLUMNS.map((c) => [{ text: c.key }, { text: c.help }, { text: c.example }]),
    [],
    [{ text: 'Importante', style: 1 }, { text: TEMPLATE_NOTE }],
    [{ text: '' }, { text: 'Se importa solo la primera hoja (Productos). Esta hoja de ayuda no se lee.' }],
  ];
  const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files: Array<[string, string]> = [
    [
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${ns}"><sheets><sheet name="Productos" sheetId="1" r:id="rId1"/><sheet name="Ayuda" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${ns}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${ns}/styles" Target="styles.xml"/></Relationships>`,
    ],
    ['xl/worksheets/sheet1.xml', sheetXml(products, [18, 32, 10, 10, 16, 10, 10])],
    ['xl/worksheets/sheet2.xml', sheetXml(help, [14, 90, 28])],
    ['xl/styles.xml', STYLES],
  ];
  return storedZip(files);
}
