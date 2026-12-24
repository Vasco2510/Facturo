import { describe, expect, it } from 'vitest';
import { navDirection, navPosition } from './navMotion';

const order = [
  { id: 'caja', sections: [{ id: 'vender' }] },
  { id: 'vitrina', sections: [{ id: 'productos' }, { id: 'registrar' }] },
];

describe('movimiento entre secciones (bloque 236)', () => {
  it('ir más adelante baja, volver sube', () => {
    const inicio = navPosition(order, 'inicio');
    const caja = navPosition(order, 'caja', 'vender');
    const productos = navPosition(order, 'vitrina', 'productos');
    const registrar = navPosition(order, 'vitrina', 'registrar');
    expect(navDirection(inicio, caja)).toBe('abajo');
    expect(navDirection(productos, registrar)).toBe('abajo');
    expect(navDirection(registrar, caja)).toBe('arriba');
    expect(navDirection(caja, inicio)).toBe('arriba');
    expect(navDirection(caja, caja)).toBe('igual');
    expect(navPosition(order, 'otro')).toBe(0);
  });
});
