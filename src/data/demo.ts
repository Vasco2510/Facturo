// Modo demo (bloque 218): una bodega ficticia con ~2 meses de historia, para mostrar Facturo sin datos reales.
// Todo se carga a través del repositorio (turnos, ventas, fiado, devoluciones, compras), con un reloj simulado: los
// datos cumplen las mismas reglas que los de una tienda de verdad. Es determinista (misma semilla = mismos datos).
// Se activa con `npm run demo` / `npm run build:demo` (modo de Vite «demo»): los datos viven solo en memoria, nunca
// tocan lo guardado en el navegador ni la nube.
import { internalEAN13 } from '../domain/barcode';
import type { PosRepository } from './repository';
import type { Customer, PaymentMethod, Product } from '../domain/types';
import { DEMO_PIN, DEMO_USERS, type DemoClock } from './demoClock';

export { createDemoClock, DEMO_PIN, DEMO_USERS, type DemoClock } from './demoClock';

/** Generador pseudoaleatorio con semilla (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Nombre, precio, costo (céntimos), categoría, peso de venta (qué tanto se vende).
const EXTRA: [string, number, number, string, number][] = [
  ['Pan francés (bolsa x10)', 300, 200, 'Panadería', 9],
  ['Huevos x6', 690, 540, 'Abarrotes', 5],
  ['Gaseosa 500 ml', 250, 170, 'Bebidas', 8],
  ['Gaseosa 1.5 L', 600, 440, 'Bebidas', 4],
  ['Cerveza lata 355 ml', 450, 330, 'Bebidas', 4],
  ['Yogur bebible 1 L', 790, 590, 'Lácteos', 2],
  ['Mantequilla 200 g', 890, 690, 'Lácteos', 1],
  ['Chocolate en barra', 150, 95, 'Golosinas', 6],
  ['Caramelos (bolsa)', 100, 60, 'Golosinas', 5],
  ['Papitas 40 g', 200, 130, 'Snacks', 6],
  ['Jabón de tocador', 290, 200, 'Limpieza', 2],
  ['Lejía 1 L', 450, 310, 'Limpieza', 2],
  ['Avena 900 g', 690, 520, 'Abarrotes', 2],
  ['Café instantáneo 50 g', 990, 760, 'Abarrotes', 1],
  ['Sal de mesa 1 kg', 150, 90, 'Abarrotes', 2],
  ['Velas x4', 300, 180, 'Hogar', 1],
];
// Costos de los 10 productos de ejemplo (src/data/seed.ts), en el mismo orden, y su categoría y peso.
const SEED_EXTRA: [number, string, number][] = [
  [400, 'Abarrotes', 6], [350, 'Abarrotes', 4], [820, 'Abarrotes', 3], [320, 'Lácteos', 6], [270, 'Abarrotes', 4],
  [520, 'Conservas', 2], [90, 'Bebidas', 8], [200, 'Golosinas', 5], [1050, 'Limpieza', 1], [620, 'Limpieza', 2],
];

const CUSTOMERS: Customer[] = [
  { docType: 'DNI', docNumber: '40000001', name: 'Carmen Ramos (demo)' },
  { docType: 'DNI', docNumber: '40000002', name: 'Luis Huamán (demo)' },
  { docType: 'DNI', docNumber: '40000003', name: 'Julia Torres (demo)' },
];

export interface DemoOptions {
  /** Último día con ventas (por defecto: hoy). La historia termina el día anterior y hoy queda con el turno abierto. */
  today?: Date;
  days?: number;
  seed?: number;
}

export interface DemoSummary {
  products: number;
  sales: number;
  days: number;
}

/** Hora del día en Lima (UTC−5, sin horario de verano) como instante. */
function limaAt(day: Date, hour: number, minute = 0): Date {
  const d = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour + 5, minute));
  return d;
}

/**
 * Carga la bodega demo en un repositorio VACÍO (el que nace con los 10 productos de ejemplo). El reloj se fija en cada
 * paso y al final vuelve a la hora real.
 */
export async function loadDemoData(repo: PosRepository, clock: DemoClock, opts: DemoOptions = {}): Promise<DemoSummary> {
  const rnd = seededRandom(opts.seed ?? 218);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const days = opts.days ?? 60; // 60: el análisis compara 30 días con los 30 anteriores completos
  const realToday = opts.today ?? new Date();
  // Día de Lima de «hoy», como fecha UTC a medianoche.
  const limaToday = new Date(realToday.getTime() - 5 * 3600_000);
  const today = new Date(Date.UTC(limaToday.getUTCFullYear(), limaToday.getUTCMonth(), limaToday.getUTCDate()));
  const dayAt = (offset: number) => new Date(today.getTime() - offset * 86_400_000);
  const owner = DEMO_USERS.owner;

  clock.set(limaAt(dayAt(days + 1), 7));
  // Equipo: el dueño con PIN y una vendedora.
  const users = await repo.listUsers();
  const ownerUser = users.find((u) => u.role === 'owner');
  if (ownerUser) await repo.setUserPin(ownerUser.id, DEMO_PIN, ownerUser.id);
  const actor = ownerUser?.id ?? 'dueno';
  const rosa = await repo.saveUser({ name: DEMO_USERS.seller, role: 'vendedor' }, actor);
  await repo.setUserPin(rosa.id, DEMO_PIN, actor);

  // Proveedores y catálogo: costos y categorías para los productos de ejemplo, y 16 más.
  const suppliers = [
    await repo.saveSupplier({ name: 'Distribuidora Lima Norte (demo)', phone: '999000111', leadDays: 2 }, owner),
    await repo.saveSupplier({ name: 'Bebidas del Sur (demo)', phone: '999000222', leadDays: 1 }, owner),
  ];
  const weights = new Map<string, number>();
  const base = await repo.listProducts();
  for (const [i, p] of base.entries()) {
    const [costCents, category, w] = SEED_EXTRA[i] ?? [Math.round(p.priceCents * 0.75), 'Abarrotes', 1];
    await repo.saveProduct({ ...p, costCents, category, stock: 80, minStock: 10 }, owner);
    weights.set(p.id, w);
  }
  const extra = await repo.importProducts(EXTRA.map(([name, priceCents, costCents, category], i) => ({
    barcode: internalEAN13(500 + i), name, priceCents, costCents, category, stock: 80, minStock: 10, unit: 'und', active: true,
  })), owner);
  extra.forEach((p, i) => weights.set(p.id, EXTRA[i][4]));
  // «Más de lo que se vende»: un producto con sobrestock para que el análisis lo marque.
  const products = (await repo.listProducts()).filter((p) => p.active && p.unit !== 'kg');
  const byWeight: Product[] = products.flatMap((p) => Array<Product>(weights.get(p.id) ?? 1).fill(p));

  let sales = 0;
  const lastSales: { id: string; productId: string }[] = [];
  for (let offset = days; offset >= 1; offset--) {
    const day = dayAt(offset);
    const weekday = day.getUTCDay(); // 0 = domingo
    const cashier = rnd() < 0.6 ? owner : DEMO_USERS.seller;
    clock.set(limaAt(day, 7, 30));
    await repo.openShift({ openingFloatCents: 10_000, user: cashier });
    let cash = 10_000; // efectivo esperado del turno: fondo + ventas en efectivo + abonos − reembolsos
    // Reposición: los lunes y jueves llega mercadería de lo que bajó del mínimo.
    if (weekday === 1 || weekday === 4) {
      clock.set(limaAt(day, 8));
      const low = (await repo.listProducts()).filter((p) => p.active && p.stock < 40);
      if (low.length) await repo.registerReceipt({ lines: low.map((p) => ({ productId: p.id, quantity: 60 })), supplier: pick(suppliers).name, document: `Guía demo ${offset}`, user: owner });
    }
    // Más ventas los fines de semana; horas pico 8–10 y 18–21.
    const count = Math.round((weekday === 0 || weekday === 6 ? 34 : 24) * (0.8 + rnd() * 0.4));
    const minutes = Array.from({ length: count }, () => {
      const r = rnd();
      const h = r < 0.35 ? 8 + rnd() * 2 : r < 0.75 ? 18 + rnd() * 3 : 10 + rnd() * 8;
      return Math.floor(h * 60);
    }).sort((a, b) => a - b);
    for (const m of minutes) {
      clock.set(limaAt(day, Math.floor(m / 60), m % 60));
      const items = new Map<string, number>();
      const n = 1 + Math.floor(rnd() * 4);
      for (let k = 0; k < n; k++) {
        const p = pick(byWeight);
        items.set(p.id, (items.get(p.id) ?? 0) + (rnd() < 0.2 ? 2 : 1));
      }
      const lines = [...items].map(([productId, quantity]) => ({ productId, quantity }));
      const price = new Map(products.map((p) => [p.id, p.priceCents]));
      const total = lines.reduce((s, l) => s + (price.get(l.productId) ?? 0) * l.quantity, 0);
      const r = rnd();
      const method: PaymentMethod = r < 0.55 ? 'efectivo' : r < 0.85 ? 'yape' : r < 0.95 ? 'tarjeta' : 'fiado';
      const customer = method === 'fiado' ? pick(CUSTOMERS) : null;
      const received = Math.ceil(total / 1000) * 1000;
      const payment = method === 'efectivo'
        ? { method, amountCents: total, receivedCents: received, changeCents: received - total }
        : method === 'yape' || method === 'tarjeta' ? { method, amountCents: total, reference: String(100000 + Math.floor(rnd() * 899999)) } : { method, amountCents: total };
      const sale = await repo.registerSale({ cashier, customer, lines, payments: [payment] });
      if (method === 'efectivo') cash += total;
      sales++;
      lastSales.push({ id: sale.id, productId: lines[0].productId });
    }
    // Una devolución de vez en cuando y abonos del fiado.
    if (rnd() < 0.15 && lastSales.length) {
      clock.set(limaAt(day, 20, 30));
      const s = lastSales[lastSales.length - 1];
      const before = cash;
      const back = await repo.returnItems({ saleId: s.id, lines: [{ productId: s.productId, quantity: 1 }], reason: 'Producto en mal estado (demo)', refundMethod: 'efectivo', user: owner });
      cash = before - (back.returns?.at(-1)?.refundCents ?? 0);
    }
    if (weekday === 6) {
      clock.set(limaAt(day, 20, 45));
      for (const c of CUSTOMERS) {
        const acct = (await repo.listCreditAccounts()).find((a) => a.docNumber === c.docNumber);
        if (acct && acct.balanceCents > 0) {
          const amountCents = Math.ceil(acct.balanceCents / 2);
          await repo.registerCreditPayment({ docType: c.docType, docNumber: c.docNumber, amountCents, method: 'efectivo', user: owner });
          cash += amountCents;
        }
      }
    }
    clock.set(limaAt(day, 21, 30));
    const expected = cash; // lo esperado del turno incluye el fondo inicial
    const off = rnd() < 0.2 ? (rnd() < 0.5 ? -100 : 50) : 0; // a veces falta o sobra algo, como en la vida real
    await repo.closeShift({ countedCents: Math.max(0, expected + off), note: off ? 'Diferencia del demo' : undefined, user: cashier });
  }
  // Hoy: turno abierto, listo para vender.
  clock.set(limaAt(today, 7, 30));
  await repo.openShift({ openingFloatCents: 10_000, user: owner });
  clock.set(null);
  return { products: products.length, sales, days };
}
