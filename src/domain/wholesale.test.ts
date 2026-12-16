import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import { SEED_PRODUCTS } from '../data/seed';
import { DEFAULT_SETTINGS } from './settings';
import { formatPEN } from './money';
import type { DiscountInput } from './discount';
import { buildActivity } from './activity';
import { withPromotions, type Promotion } from './promotions';
import { ticketModel } from './ticket';
import { cleanTiers, parseTiers, tierFor, tiersSummary, tiersText, wholesaleCents } from './wholesale';

describe('precio por mayor', () => {
  it('lee el formulario y valida contra el precio normal', () => {
    expect(parseTiers('')).toEqual({ tiers: [] });
    expect(parseTiers('24 a 4.00; 12 = 4,20')).toEqual({ tiers: [{ minQty: 24, priceCents: 400 }, { minQty: 12, priceCents: 420 }] });
    expect(parseTiers('2,5 kg a S/ 4')).toEqual({ tiers: [{ minQty: 2.5, priceCents: 400 }] });
    expect(parseTiers('doce a 4')).toMatchObject({ error: expect.stringContaining('No entiendo') });
    const ok = cleanTiers([{ minQty: 24, priceCents: 400 }, { minQty: 12, priceCents: 420 }], 480, 'und');
    expect(ok).toEqual({ tiers: [{ minQty: 12, priceCents: 420 }, { minQty: 24, priceCents: 400 }] });
    expect(cleanTiers([{ minQty: 12, priceCents: 480 }], 480, 'und')).toMatchObject({ error: expect.stringContaining('menor que el precio normal') });
    expect(cleanTiers([{ minQty: 12, priceCents: 400 }, { minQty: 24, priceCents: 420 }], 480, 'und')).toMatchObject({ error: expect.stringContaining('menor que el anterior') });
    expect(cleanTiers([{ minQty: 1.5, priceCents: 400 }], 480, 'und')).toMatchObject({ error: expect.stringContaining('entero') });
    expect(cleanTiers([{ minQty: 1.5, priceCents: 400 }], 450, 'kg')).toEqual({ tiers: [{ minQty: 1.5, priceCents: 400 }] });
    expect(cleanTiers([1, 2, 3, 4].map((i) => ({ minQty: i * 10, priceCents: 400 - i })), 480, 'und')).toMatchObject({ error: expect.stringContaining('máximo 3') });
    const tiers = [{ minQty: 12, priceCents: 420 }, { minQty: 24, priceCents: 400 }];
    expect(tiersText(tiers)).toBe('12 a 4.20; 24 a 4.00');
    expect(tiersSummary(tiers, 'und')).toBe(`x12: ${formatPEN(420)} · x24: ${formatPEN(400)}`);
    expect(tierFor(tiers, 11)).toBeNull();
    expect(tierFor(tiers, 30)).toEqual({ minQty: 24, priceCents: 400 });
    expect(wholesaleCents(tiers, 12, 480)).toBe(720);
    expect(wholesaleCents([{ minQty: 2.5, priceCents: 400 }], 3.25, 450)).toBe(163); // 0.50 × 3.25 = 1.625 → 1.63
  });

  it('la caja usa lo que más conviene: promoción o precio por mayor, sin sumarlos; el manual manda', () => {
    const wholesale = [{ minQty: 12, priceCents: 420 }];
    const base: { productId: string; unitPriceCents: number; wholesale: typeof wholesale; discount?: DiscountInput } = { productId: 'a', unitPriceCents: 480, wholesale };
    const promo = (p: Partial<Promotion>): Promotion => ({ id: 'p', productId: 'a', kind: 'nxm', n: 3, m: 2, active: true, createdBy: 'Admin', createdAt: '', ...p });
    // 3x2 con 12: ahorra 4 × 480 = 1920 > 720.
    expect(withPromotions([{ ...base, quantity: 12 }], [promo({})], '2026-12-16')[0].discount).toMatchObject({ value: 1920, promotionId: 'p' });
    // 6 por S/ 27.00 con 12: ahorra 360 < 720.
    const [w] = withPromotions([{ ...base, quantity: 12 }], [promo({ kind: 'nforx', n: 6, m: undefined, priceCents: 2700 })], '2026-12-16');
    expect(w.discount).toEqual({ kind: 'amount', value: 720, reason: `Por mayor: desde 12 a ${formatPEN(420)} c/u`, approvedBy: 'Precio por mayor', wholesale: true });
    expect(withPromotions([{ ...base, quantity: 11 }], [], '2026-12-16')[0].discount).toBeUndefined();
    const manual = { kind: 'amount' as const, value: 10, reason: 'golpeado' };
    expect(withPromotions([{ ...base, quantity: 12, discount: manual }], [], '2026-12-16')[0].discount).toBe(manual);
    // A granel también: sin promociones, pero con precio por kg menor.
    expect(withPromotions<{ productId: string; unitPriceCents: number; quantity: number; unit: string; wholesale: { minQty: number; priceCents: number }[]; discount?: DiscountInput }>([{ productId: 'k', unitPriceCents: 450, quantity: 5, unit: 'kg', wholesale: [{ minQty: 5, priceCents: 400 }] }], [promo({ productId: 'k' })], '2026-12-16')[0].discount).toMatchObject({ value: 250, wholesale: true });
  });

  it('el repositorio lo aplica con el catálogo, ignora uno falso de la caja y no lo cuenta como descuento manual', async () => {
    let n = 0;
    const r = new LocalRepository(new MemoryStore(), { newId: () => `id${++n}` });
    const arroz = SEED_PRODUCTS[0];
    await expect(r.saveProduct({ ...arroz, wholesale: [{ minQty: 12, priceCents: 500 }] }, 'Admin')).rejects.toThrow('menor que el precio normal');
    const saved = await r.saveProduct({ ...arroz, wholesale: [{ minQty: 12, priceCents: 420 }] }, 'Admin');
    expect(saved.wholesale).toEqual([{ minQty: 12, priceCents: 420 }]);
    // Bajar el precio normal por debajo del de mayor se rechaza; sin el campo, el de mayor se conserva.
    const { wholesale: _w, ...noField } = saved;
    await expect(r.saveProduct({ ...noField, priceCents: 400 }, 'Admin')).rejects.toThrow('menor que el precio normal');
    expect((await r.saveProduct({ ...noField, name: 'Arroz extra 1 kg' }, 'Admin')).wholesale).toEqual([{ minQty: 12, priceCents: 420 }]);

    const sale = await r.registerSale({
      cashier: 'Caja 1', customer: null,
      lines: [{ productId: arroz.id, quantity: 12, discount: { kind: 'amount', value: 3000, reason: 'Por mayor falso', wholesale: true } }],
      payments: [{ method: 'efectivo', amountCents: 12 * 420 }],
    });
    expect(sale.totalCents).toBe(5040);
    expect(sale.lines[0].discount).toMatchObject({ cents: 720, wholesale: true, user: 'Precio por mayor' });
    expect(sale.lines[0]).not.toHaveProperty('wholesale');
    const t = ticketModel(sale, DEFAULT_SETTINGS);
    expect(t.lines[0].discount).toMatch(/^Por mayor: desde 12 a S\/.4\.20 c\/u \(−S\/.7\.20\)$/);
    expect(buildActivity(r.exportState()).some((a) => a.kind === 'descuento')).toBe(false);
    expect(buildActivity(r.exportState()).some((a) => a.detail.includes('por mayor: x12'))).toBe(true);
    // Sin llegar a 12, precio normal.
    const small = await r.registerSale({ cashier: 'Caja 1', customer: null, lines: [{ productId: arroz.id, quantity: 2 }], payments: [{ method: 'yape', amountCents: 960 }] });
    expect(small.lines[0].discount).toBeUndefined();
    // Quitarlo con la lista vacía.
    expect((await r.saveProduct({ ...saved, wholesale: [] }, 'Admin')).wholesale).toBeUndefined();
  });
});
