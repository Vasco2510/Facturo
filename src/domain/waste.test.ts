import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import { SEED_PRODUCTS } from '../data/seed';
import { wasteNote, wasteProblem, wasteReport, wasteToCsv } from './waste';

const day = (iso: string) => iso.slice(0, 10);

describe('mermas con motivo (bloque 62)', () => {
  it('valida motivo, cantidad y la nota de "Otro"', () => {
    expect(wasteProblem({ quantity: 1, reason: '' }, 'und')).toMatch(/motivo/);
    expect(wasteProblem({ quantity: 0, reason: 'roto' }, 'und')).toMatch(/Cantidad/);
    expect(wasteProblem({ quantity: 1.5, reason: 'roto' }, 'und')).toMatch(/enteras/);
    expect(wasteProblem({ quantity: 1.255, reason: 'vencido' }, 'kg')).toBeNull();
    expect(wasteProblem({ quantity: 1.2555, reason: 'vencido' }, 'kg')).toMatch(/Cantidad/);
    expect(wasteProblem({ quantity: 1, reason: 'otro', note: ' x ' }, 'und')).toMatch(/Otro/);
    expect(wasteProblem({ quantity: 1, reason: 'otro', note: 'se cayó del camión' }, 'und')).toBeNull();
    expect(wasteNote('consumo', ' almuerzo ')).toBe('Merma: consumo interno · almuerzo');
  });

  it('descuenta stock, guarda el costo del momento y arma el reporte', async () => {
    let n = 0;
    let t = Date.parse('2026-12-10T15:00:00Z');
    const r = new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date((t += 86_400_000)) });
    const [a, b] = SEED_PRODUCTS;
    await r.saveProduct({ ...a, costCents: 300 }, 'Admin');
    await r.saveProduct({ ...b, costCents: undefined }, 'Admin');
    const m1 = await r.registerWaste({ productId: a.id, quantity: 2, reason: 'vencido', user: 'Ana' });
    expect(m1).toMatchObject({ type: 'adjustment', quantity: -2, stockAfter: a.stock - 2, note: 'Merma: vencido', waste: { reason: 'vencido', unitCostCents: 300 } });
    await r.saveProduct({ ...a, costCents: 500 }, 'Admin'); // el costo sube después: la merma ya registrada no cambia
    await r.registerWaste({ productId: a.id, quantity: 1, reason: 'vencido', user: 'Ana' });
    await r.registerWaste({ productId: a.id, quantity: 1, reason: 'robo', user: 'Ana' });
    await r.registerWaste({ productId: b.id, quantity: 3, reason: 'roto', note: 'cayó', user: 'Ana' });
    await expect(r.registerWaste({ productId: a.id, quantity: 1, reason: 'otro', user: 'Ana' })).rejects.toThrow(/Otro/);
    await expect(r.registerWaste({ productId: 'x', quantity: 1, reason: 'robo', user: 'Ana' })).rejects.toThrow(/no encontrado/);
    expect((await r.listProducts()).find((p) => p.id === a.id)!.stock).toBe(a.stock - 4);

    const products = await r.listProducts();
    const movements = await r.listMovements(undefined, 1000);
    const rep = wasteReport(movements, products, '2026-12-01', '2027-01-31', day);
    expect(rep.totalCostCents).toBe(600 + 500 + 500);
    expect(rep.withoutCost).toBe(1);
    expect(rep.byReason).toEqual([
      { reason: 'vencido', count: 2, costCents: 1100, withoutCost: 0 },
      { reason: 'roto', count: 1, costCents: 0, withoutCost: 1 },
      { reason: 'robo', count: 1, costCents: 500, withoutCost: 0 },
    ]);
    expect(rep.rows.map((x) => [x.name, x.reason, x.quantity, x.costCents])).toEqual([
      [a.name, 'vencido', 3, 1100], [a.name, 'robo', 1, 500], [b.name, 'roto', 3, null],
    ]);
    // Solo el día de la primera merma (el reloj de prueba avanza un día por llamada).
    const d1 = day(m1.createdAt);
    expect(wasteReport(movements, products, d1, d1, day).totalCostCents).toBe(600);
    expect(wasteReport(movements, products, '2026-01-01', '2026-01-31', day).rows).toEqual([]);
    const csv = wasteToCsv(rep).split('\r\n');
    expect(csv[0]).toContain('producto;motivo;cantidad;registros;costo');
    expect(csv[3].split(';')).toEqual([b.name, 'Roto o dañado', '3', '1', '']);
  });
});
