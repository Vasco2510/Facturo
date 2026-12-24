import { describe, expect, it } from 'vitest';
import { fichaMissing, missingText, nameWithoutAmount, prefillFromLive, presentationFrom } from './fichaFill';
import type { LivePrice } from './livePrices';

const hit = (label: string, priceCents: number, name = 'Chocolate SUBLIME Clásico 30g'): LivePrice => ({
  source: label.toLowerCase(), label, name, priceCents, regularCents: priceCents, offer: false, url: 'https://x.pe/p', match: 'nombre',
});

describe('Completar ficha (bloque 236)', () => {
  it('presentación: envase si alguien lo dice, y la cantidad', () => {
    expect(presentationFrom('Gaseosa INCA KOLA Botella 500ml')).toBe('botella 500 ml');
    expect(presentationFrom('Shampoo 50 ml', 'Shampoo Sachet 50ml')).toBe('sachet 50 ml');
    expect(presentationFrom('Arroz Costeño Bolsa 1kg')).toBe('bolsa 1 kg');
    expect(presentationFrom('Aceite 1 L')).toBe('1 L');
    expect(presentationFrom('Chocolate Sublime')).toBeUndefined();
  });

  it('el nombre va sin la cantidad (tiene su propio campo)', () => {
    expect(nameWithoutAmount('Chocolate Sublime 30 g')).toBe('Chocolate Sublime');
    expect(nameWithoutAmount('Inca Kola 500ml botella')).toBe('Inca Kola botella');
  });

  it('con varios precios se usa el promedio', () => {
    const f = prefillFromLive({
      title: 'Chocolate Sublime 30 g',
      info: { name: 'Chocolate Sublime', brand: 'Nestlé', content: '30 g' },
      results: [hit('Tottus', 230), hit('Plaza Vea', 210), hit('Wong', 240)],
    });
    expect(f).toEqual({ name: 'Chocolate Sublime', brand: 'Nestlé', content: '30 g', priceCents: 227, pricesUsed: 3 });
  });

  it('sin sugerencia del catálogo: nombre y presentación desde lo que dicen las tiendas', () => {
    const f = prefillFromLive({ title: 'Gaseosa INCA KOLA Botella 500ml', results: [hit('Plaza Vea', 360, 'Gaseosa INCA KOLA Botella 500ml')] });
    expect(f).toMatchObject({ name: 'Gaseosa INCA KOLA', content: 'botella 500 ml', priceCents: 360, pricesUsed: 1 });
  });

  it('la ficha está completa solo con nombre, precio y presentación', () => {
    expect(fichaMissing({ name: 'Chocolate', priceCents: 230, content: '30 g' })).toEqual([]);
    expect(fichaMissing({ name: ' ', priceCents: null, content: '' })).toEqual(['nombre', 'precio de venta', 'presentación']);
    expect(missingText(['precio de venta', 'presentación'])).toBe('Falta: precio de venta y presentación.');
    expect(missingText(['nombre', 'precio de venta', 'presentación'])).toBe('Falta: nombre, precio de venta y presentación.');
    expect(missingText([])).toBe('');
  });
});
