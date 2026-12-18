import { readXlsxTable } from './xlsx';
import { parsePEN } from './money';
import { parseQty, roundQty } from './scale';
import type { Cents } from './types';

/** Lee CSV con `;` o `,` (detecta por el encabezado), comillas dobles y BOM. Devuelve filas de celdas. */
export function parseCsvRows(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/**
 * Una fila del archivo, ya leída. Una celda vacía (o una columna que no viene) queda sin valor: al crear se usa
 * lo de siempre (stock 0) y al actualizar significa «no cambia».
 */
export interface ImportRow {
  line: number; // fila del archivo (1 = encabezado)
  barcode: string;
  name?: string;
  priceCents?: Cents;
  /** Stock (conteo o lo que llegó, según el modo elegido al importar). */
  stock?: number;
  category?: string;
  costCents?: Cents;
  minStock?: number;
  /** Errores de la fila que se ven sin mirar Productos (formato, código repetido en el archivo…). */
  errors: string[];
}

const COLS = { codigo: 'barcode', nombre: 'name', precio: 'price', stock: 'stock', categoria: 'category', costo: 'cost', minimo: 'min', stock_minimo: 'min' } as const;
type ColKey = (typeof COLS)[keyof typeof COLS];
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, '_');

/** Máximo de filas por archivo. */
export const MAX_IMPORT_ROWS = 5000;

/**
 * Convierte una tabla (encabezado + filas de celdas) en filas listas para revisar. Sirve igual para CSV y para
 * Excel: el lector de cada formato solo arma la tabla. La columna `codigo` es obligatoria; las demás
 * (nombre, precio, stock, categoria, costo, minimo) son opcionales y en cualquier orden. Nada se guarda aquí;
 * lo que cambia contra Productos lo dice `planImport` (importPlan.ts).
 */
export function parseProductTable(table: string[][]): { rows: ImportRow[] } | { error: string } {
  const all = table.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (all.length < 2) return { error: 'El archivo está vacío o solo tiene el encabezado.' };
  const idx: Partial<Record<ColKey, number>> = {};
  all[0].map((h) => fold(String(h ?? ''))).forEach((h, i) => {
    const key = COLS[h as keyof typeof COLS];
    if (key && idx[key] == null) idx[key] = i;
  });
  if (idx.barcode == null) return { error: 'Falta la columna «codigo» en el encabezado (por ejemplo: codigo;nombre;precio;stock).' };
  if (Object.keys(idx).length < 2) return { error: 'Además del código, el encabezado debe traer qué cambiar: nombre, precio, stock, categoria, costo o minimo.' };
  if (all.length - 1 > MAX_IMPORT_ROWS) return { error: `Máximo ${MAX_IMPORT_ROWS} productos por archivo.` };

  const seen = new Map<string, number>();
  const rows: ImportRow[] = all.slice(1).map((cells, n) => {
    const get = (k: ColKey) => (idx[k] != null ? String(cells[idx[k]!] ?? '').trim() : '');
    const errors: string[] = [];
    const barcode = get('barcode').replace(/\s+/g, '');
    const row: ImportRow = { line: n + 2, barcode, errors };
    if (!barcode) errors.push('falta el código');
    const name = get('name').replace(/\s+/g, ' ');
    if (name) {
      if (name.length > 80) errors.push('nombre muy largo (máx. 80)');
      row.name = name;
    }
    const price = get('price');
    if (price) {
      const c = parsePEN(price);
      if (c == null || c <= 0) errors.push('precio inválido');
      else row.priceCents = c;
    }
    const stockText = get('stock');
    if (stockText) {
      const q = parseQty(stockText);
      if (!Number.isFinite(q) || q < 0 || roundQty(q) !== q) errors.push('stock inválido (número desde 0)');
      else row.stock = q;
    }
    const category = get('category').replace(/\s+/g, ' ');
    if (category) row.category = category;
    const cost = get('cost');
    if (cost) {
      const c = parsePEN(cost);
      if (c == null) errors.push('costo inválido');
      else row.costCents = c;
    }
    const min = get('min');
    if (min) {
      const m = Number(min);
      if (!Number.isInteger(m) || m < 0) errors.push('mínimo inválido');
      else row.minStock = m;
    }
    if (barcode) {
      const prev = seen.get(barcode);
      if (prev != null) errors.push(`código repetido (fila ${prev})`);
      else seen.set(barcode, row.line);
    }
    return row;
  });
  return { rows };
}

/** Lee el CSV y arma las filas (ver `parseProductTable`). */
export function parseProductCsv(text: string): { rows: ImportRow[] } | { error: string } {
  return parseProductTable(parseCsvRows(text));
}

/** ¿El nombre del archivo es de Excel (.xlsx)? Lo demás se lee como CSV. */
export const isXlsxName = (name: string) => /\.xlsx$/i.test(name.trim());

/** Lee la primera hoja de un Excel (.xlsx) y arma las filas igual que el CSV (bloque 115). */
export async function parseProductXlsx(data: Uint8Array | ArrayBuffer): Promise<{ rows: ImportRow[] } | { error: string }> {
  const r = await readXlsxTable(data);
  return 'error' in r ? r : parseProductTable(r.table);
}
