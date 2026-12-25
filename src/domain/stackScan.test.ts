import { describe, expect, it } from 'vitest';
import { EMPTY_GATE, REPEAT_WINDOW_MS, pushScan, scanCountLabel, scanGate, undoLastScan, type ScanEntry, type ScanGateState } from './stackScan';
import { cartReducer } from './cart';
import type { CartLine, Product } from './types';

/** Pasa una serie de lecturas (código, ms) por la regla y devuelve el veredicto de cada una. */
function run(reads: [string, number][]): string[] {
  let g: ScanGateState = EMPTY_GATE;
  return reads.map(([code, at]) => {
    const r = scanGate(g, code, at);
    g = r.state;
    return r.verdict;
  });
}

describe('regla de doble lectura (1.5 s)', () => {
  it('la ventana es de 1.5 s', () => {
    expect(REPEAT_WINDOW_MS).toBe(1500);
  });

  it('el primer código se acepta y códigos distintos seguidos también', () => {
    expect(run([['A', 0], ['B', 100], ['C', 200], ['A', 300]])).toEqual(['accept', 'accept', 'accept', 'accept']);
  });

  it('el mismo código que sigue delante de la cámara no se suma ni se pregunta', () => {
    // Cuadros cada 120 ms durante 3 s: una sola suma, la ventana se corre mientras se siga viendo.
    const reads: [string, number][] = Array.from({ length: 26 }, (_, i) => ['A', i * 120]);
    const v = run(reads);
    expect(v[0]).toBe('accept');
    expect(v.slice(1).every((x) => x === 'ignore')).toBe(true);
  });

  it('el mismo código que vuelve dentro de 1.5 s pide confirmar una sola vez', () => {
    expect(run([['A', 0], ['A', 900], ['A', 1000], ['A', 1700]])).toEqual(['accept', 'repeat', 'ignore', 'ignore']);
  });

  it('pasado 1.5 s sin verlo, el mismo código se suma otra vez', () => {
    expect(run([['A', 0], ['A', 1500]])).toEqual(['accept', 'accept']);
    expect(run([['A', 0], ['A', 100], ['A', 1700]])).toEqual(['accept', 'ignore', 'accept']);
    // Tras la pregunta, una nueva racha vuelve a empezar.
    expect(run([['A', 0], ['A', 800], ['A', 2400], ['A', 3000]])).toEqual(['accept', 'repeat', 'accept', 'repeat']);
  });

  it('otro código en medio corta la racha', () => {
    expect(run([['A', 0], ['B', 300], ['A', 600]])).toEqual(['accept', 'accept', 'accept']);
  });

  it('un código vacío o con espacios se ignora y los espacios no cuentan', () => {
    expect(run([['  ', 0], ['A', 10], [' A ', 900]])).toEqual(['ignore', 'accept', 'repeat']);
  });

  it('acepta otra ventana (InventoryView y pruebas)', () => {
    expect(scanGate(scanGate(EMPTY_GATE, 'A', 0).state, 'A', 2500, 3000).verdict).toBe('repeat');
    expect(scanGate(scanGate(EMPTY_GATE, 'A', 0).state, 'A', 3000, 3000).verdict).toBe('accept');
  });
});

const product = (id: string, name: string, extra: Partial<Product> = {}): Product =>
  ({ id, barcode: `77500000000${id}`, name, priceCents: 100, unit: 'und', stock: 50, minStock: 0, active: true, ...extra }) as Product;

describe('deshacer el último', () => {
  const arroz = product('1', 'Arroz');
  const azucar = product('2', 'Azúcar');
  const queso = product('3', 'Queso', { unit: 'kg' });

  function scanAll(items: [Product, number][]): { lines: CartLine[]; stack: ScanEntry[] } {
    let lines: CartLine[] = [];
    let stack: ScanEntry[] = [];
    for (const [p, q] of items) {
      lines = cartReducer(lines, { type: 'scan', product: p, quantity: q });
      stack = pushScan(stack, { productId: p.id, name: p.name, quantity: q });
    }
    return { lines, stack };
  }

  it('resta una unidad del último producto leído y lo quita si queda en cero', () => {
    const { lines, stack } = scanAll([[arroz, 1], [azucar, 1], [arroz, 1]]);
    expect(lines.find((l) => l.productId === '1')!.quantity).toBe(2);
    const r1 = undoLastScan(lines, stack);
    expect(r1.undone?.name).toBe('Arroz');
    expect(r1.lines.find((l) => l.productId === '1')!.quantity).toBe(1);
    const r2 = undoLastScan(r1.lines, r1.stack);
    expect(r2.undone?.name).toBe('Azúcar');
    expect(r2.lines.map((l) => l.productId)).toEqual(['1']);
    const r3 = undoLastScan(r2.lines, r2.stack);
    expect(r3.lines).toEqual([]);
    const r4 = undoLastScan(r3.lines, r3.stack);
    expect(r4.undone).toBeNull();
    expect(r4.stack).toEqual([]);
  });

  it('a granel quita el peso sumado; balanza con decimales', () => {
    const { lines, stack } = scanAll([[queso, 0.5], [queso, 0.25]]);
    expect(lines[0].quantity).toBe(0.75);
    const r = undoLastScan(lines, stack);
    expect(r.lines[0].quantity).toBe(0.5);
  });

  it('salta lecturas de productos que ya no están en el carrito', () => {
    const { lines, stack } = scanAll([[arroz, 1], [azucar, 1]]);
    const sinAzucar = cartReducer(lines, { type: 'remove', productId: '2' });
    const r = undoLastScan(sinAzucar, stack);
    expect(r.undone?.name).toBe('Arroz');
    expect(r.lines).toEqual([]);
    expect(r.stack).toEqual([]);
  });

  it('si bajaron la cantidad a mano, deshacer no deja negativos', () => {
    const { lines, stack } = scanAll([[arroz, 3]]);
    const bajada = cartReducer(lines, { type: 'setQty', productId: '1', quantity: 2 });
    expect(undoLastScan(bajada, stack).lines).toEqual([]);
  });

  it('no cambia el carrito ni la pila que recibe', () => {
    const { lines, stack } = scanAll([[arroz, 1], [azucar, 1]]);
    const copyLines = JSON.stringify(lines);
    const copyStack = JSON.stringify(stack);
    undoLastScan(lines, stack);
    expect(JSON.stringify(lines)).toBe(copyLines);
    expect(JSON.stringify(stack)).toBe(copyStack);
  });

  it('la pila guarda las últimas 50 y descarta cantidades en cero', () => {
    let s: ScanEntry[] = [];
    for (let i = 0; i < 60; i++) s = pushScan(s, { productId: String(i), name: `P${i}`, quantity: 1 });
    expect(s).toHaveLength(50);
    expect(s[0].productId).toBe('10');
    expect(pushScan(s, { productId: 'x', name: 'X', quantity: 0 })).toHaveLength(50);
  });

  it('el contador de lecturas', () => {
    expect(scanCountLabel([])).toBe('Apunta a un código');
    expect(scanCountLabel([{ productId: '1', name: 'A', quantity: 1 }])).toBe('1 lectura');
    expect(scanCountLabel(scanAll([[arroz, 1], [azucar, 1]]).stack)).toBe('2 lecturas');
  });
});
