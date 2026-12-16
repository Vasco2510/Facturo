import { parsePEN } from './money';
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

export interface ImportRow {
  line: number; // fila del archivo (1 = encabezado)
  barcode: string;
  name: string;
  priceCents: Cents | null;
  stock: number;
  category?: string;
  costCents?: Cents;
  minStock?: number;
  errors: string[];
}

const COLS = { codigo: 'barcode', nombre: 'name', precio: 'price', stock: 'stock', categoria: 'category', costo: 'cost', minimo: 'min' } as const;
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, '_');

/**
 * Convierte el CSV en filas listas para revisar. Encabezado obligatorio con codigo;nombre;precio;stock
 * (y opcionales categoria;costo;minimo). Cada fila trae sus errores; nada se guarda aquí.
 */
export function parseProductCsv(text: string, existingBarcodes: Set<string>): { rows: ImportRow[] } | { error: string } {
  const all = parseCsvRows(text);
  if (all.length < 2) return { error: 'El archivo está vacío o solo tiene el encabezado.' };
  const header = all[0].map(fold);
  const idx: Partial<Record<(typeof COLS)[keyof typeof COLS], number>> = {};
  header.forEach((h, i) => {
    const key = COLS[h as keyof typeof COLS] ?? (h === 'stock_minimo' ? 'min' : h === 'categoría' ? 'category' : undefined);
    if (key && idx[key] == null) idx[key] = i;
  });
  const missing = (['barcode', 'name', 'price', 'stock'] as const).filter((k) => idx[k] == null);
  if (missing.length) return { error: 'Faltan columnas en el encabezado. Debe empezar con: codigo;nombre;precio;stock' };
  if (all.length - 1 > 5000) return { error: 'Máximo 5000 productos por archivo.' };

  const seen = new Map<string, number>();
  const rows: ImportRow[] = all.slice(1).map((cells, n) => {
    const get = (k: keyof typeof idx) => (idx[k] != null ? (cells[idx[k]!] ?? '').trim() : '');
    const errors: string[] = [];
    const barcode = get('barcode').replace(/\s+/g, '');
    const name = get('name');
    if (!barcode) errors.push('falta el código');
    if (!name) errors.push('falta el nombre');
    if (name.length > 80) errors.push('nombre muy largo (máx. 80)');
    const priceCents = parsePEN(get('price'));
    if (priceCents == null || priceCents <= 0) errors.push('precio inválido');
    const stockText = get('stock');
    const stock = stockText ? Number(stockText) : 0;
    if (!Number.isInteger(stock) || stock < 0) errors.push('stock inválido (entero desde 0)');
    const row: ImportRow = { line: n + 2, barcode, name, priceCents, stock, errors };
    const category = get('category');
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
      if (existingBarcodes.has(barcode)) errors.push('el código ya existe en Productos');
      const prev = seen.get(barcode);
      if (prev != null) errors.push(`código repetido (fila ${prev})`);
      else seen.set(barcode, row.line);
    }
    return row;
  });
  return { rows };
}
