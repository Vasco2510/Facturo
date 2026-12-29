import { beforeAll, describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from './localRepository';
import { createDemoClock, DEMO_PIN, loadDemoData, seededRandom } from './demo';
import { businessAnalytics } from '../domain/analytics';

const TODAY = new Date('2026-12-28T15:00:00.000Z'); // 10:00 en Lima
/** Día de Lima (UTC−5) de un instante, sin depender de la zona horaria de la máquina (CI corre en UTC). */
const limaDay = (iso: string) => new Date(Date.parse(iso) - 5 * 3600_000).toISOString().slice(0, 10);

async function demo(seed?: number) {
  const clock = createDemoClock();
  const repo = new LocalRepository(new MemoryStore(), { now: clock.now });
  const summary = await loadDemoData(repo, clock, { today: TODAY, seed });
  return { repo, clock, summary };
}

describe('modo demo (bloque 218)', () => {
  // Una sola carga para las pruebas que solo leen (cada carga son ~1 600 ventas por el repositorio: unos segundos).
  let shared: Awaited<ReturnType<typeof demo>>;
  beforeAll(async () => {
    shared = await demo();
  }, 60_000);

  it('el azar con semilla se repite', () => {
    const a = seededRandom(7), b = seededRandom(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(seededRandom(8)()).not.toBe(seededRandom(7)());
  });

  it('carga 2 meses de una bodega: ventas cada día, turnos cerrados y hoy uno abierto', async () => {
    const { repo, clock, summary } = shared;
    expect(summary.days).toBe(60);
    expect(summary.products).toBe(26);
    expect(summary.sales).toBeGreaterThan(1300);
    const sales = await repo.listSales(5000);
    expect(sales).toHaveLength(summary.sales);
    const days = new Set(sales.map((s) => limaDay(s.createdAt)));
    expect(days.size).toBe(60);
    expect(days.has('2026-12-28')).toBe(false); // hoy empieza sin ventas
    const shifts = await repo.listShifts(100);
    expect(shifts.filter((s) => s.closed)).toHaveLength(60);
    expect((await repo.getOpenShift())?.openedAt).toBe('2026-12-28T12:30:00.000Z');
    // Medios de pago variados, fiado con abonos y alguna devolución.
    const methods = new Set(sales.flatMap((s) => s.payments.map((p) => p.method)));
    for (const m of ['efectivo', 'yape', 'tarjeta', 'fiado'] as const) expect(methods.has(m)).toBe(true);
    expect(sales.some((s) => (s.returns ?? []).length > 0)).toBe(true);
    expect((await repo.listCreditPayments()).length).toBeGreaterThan(0);
    // El reloj vuelve a la hora real al terminar.
    expect(Math.abs(clock.now().getTime() - Date.now())).toBeLessThan(60_000);
  });

  it('los cierres cuadran casi siempre (como en una tienda) y nadie queda con stock negativo', async () => {
    const { repo } = shared;
    const closed = (await repo.listShifts(100)).filter((s) => s.closed);
    const exact = closed.filter((s) => s.closed!.differenceCents === 0).length;
    expect(exact / closed.length).toBeGreaterThan(0.6);
    expect(closed.every((s) => Math.abs(s.closed!.differenceCents) <= 100)).toBe(true);
    expect((await repo.listProducts()).every((p) => p.stock >= 0)).toBe(true);
  });

  it('el dueño y la vendedora entran con el PIN del demo', async () => {
    const { repo } = shared;
    const users = await repo.listUsers();
    expect(users.map((u) => u.name).sort()).toEqual(['Dueño', 'Rosa']);
    for (const u of users) expect((await repo.checkPin(u.id, DEMO_PIN)).kind).toBe('ok');
  });

  it('el análisis tiene qué mostrar: ganancia, horas pico y medios de pago', async () => {
    const { repo } = shared;
    const a = businessAnalytics({ sales: await repo.listSales(5000), products: await repo.listProducts(), visits: [], today: '2026-12-28', dayOf: limaDay, hourOf: (iso) => new Date(Date.parse(iso) - 5 * 3600_000).getUTCHours() });
    expect(a.count.value).toBeGreaterThan(500);
    expect(a.margin.cents).toBeGreaterThan(0);
    expect(a.margin.coveragePct).toBe(100); // todos los productos del demo tienen costo
    expect(a.peak).not.toBeNull();
  }, 30_000);

  it('es determinista: la misma semilla da las mismas ventas', async () => {
    const one = await demo(5);
    const two = await demo(5);
    const totals = async (r: LocalRepository) => (await r.listSales(5000)).map((s) => s.totalCents);
    expect(await totals(one.repo)).toEqual(await totals(two.repo));
  }, 60_000);
});
