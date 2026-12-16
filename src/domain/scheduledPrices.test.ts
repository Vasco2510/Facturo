import { describe, expect, it } from 'vitest';
import { duePrices, scheduledPriceProblem, type ScheduledPrice } from './scheduledPrices';
import type { Product } from './types';

const prod = { id: 'a', barcode: 'a', name: 'Agua', priceCents: 150, unit: 'und', stock: 0, active: true, minStock: 0, wholesale: [{ minQty: 12, priceCents: 120 }] } as Product;
const sp = (id: string, startsOn: string, status: ScheduledPrice['status'] = 'pendiente', createdAt = '2026-12-01T00:00:00Z'): ScheduledPrice => ({
  id,
  productId: 'a',
  priceCents: 170,
  startsOn,
  createdAt,
  user: 'Admin',
  status,
});

describe('precio programado', () => {
  it('valida el precio, la fecha, el precio por mayor y que no haya otro pendiente', () => {
    const ok = { productId: 'a', priceCents: 170, startsOn: '2026-12-20' };
    expect(scheduledPriceProblem(ok, [prod], '2026-12-16', [])).toBeNull();
    expect(scheduledPriceProblem({ ...ok, productId: 'x' }, [prod], '2026-12-16', [])).toBe('Producto no encontrado');
    expect(scheduledPriceProblem({ ...ok, priceCents: 5 }, [prod], '2026-12-16', [])).toMatch(/al menos/);
    expect(scheduledPriceProblem({ ...ok, startsOn: '2026-02-30' }, [prod], '2026-12-16', [])).toBe('Elige la fecha desde la que rige');
    expect(scheduledPriceProblem({ ...ok, startsOn: '2026-12-16' }, [prod], '2026-12-16', [])).toMatch(/desde mañana/);
    expect(scheduledPriceProblem({ ...ok, startsOn: '2028-01-01' }, [prod], '2026-12-16', [])).toBe('Como máximo un año adelante');
    expect(scheduledPriceProblem({ ...ok, priceCents: 150 }, [prod], '2026-12-16', [])).toBe('Es el mismo precio de ahora');
    expect(scheduledPriceProblem({ ...ok, priceCents: 120 }, [prod], '2026-12-16', [])).toMatch(/por mayor desde 12/);
    expect(scheduledPriceProblem(ok, [prod], '2026-12-16', [sp('1', '2026-12-18')])).toMatch(/Ya hay un precio programado para Agua/);
    expect(scheduledPriceProblem(ok, [prod], '2026-12-16', [sp('1', '2026-12-18', 'cancelado')])).toBeNull();
  });

  it('elige los pendientes que ya rigen, en orden', () => {
    const list = [sp('3', '2026-12-17'), sp('1', '2026-12-16', 'pendiente', '2026-12-02T00:00:00Z'), sp('2', '2026-12-16'), sp('4', '2026-12-10', 'cancelado')];
    expect(duePrices(list, '2026-12-16').map((x) => x.id)).toEqual(['2', '1']);
    expect(duePrices(list, '2026-12-17').map((x) => x.id)).toEqual(['2', '1', '3']);
  });
});
