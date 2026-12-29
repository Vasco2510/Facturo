import { describe, expect, it } from 'vitest';
import { BACK_TRAIL_MAX, EXIT_WINDOW_MS, backStep, createBackStack, leavePlace, showBackArrow, type NavPlace } from './backNav';

const inicio: NavPlace = { kind: 'inicio' };
const caja: NavPlace = { kind: 'pantalla', module: 'caja', section: 'vender' };
const prod: NavPlace = { kind: 'pantalla', module: 'vitrina', section: 'productos' };
const pin: NavPlace = { kind: 'pin' };

describe('recorrido', () => {
  it('anota de dónde se sale, sin repetir; ir a Inicio lo corta', () => {
    let t = leavePlace([], inicio, caja);
    t = leavePlace(t, caja, prod);
    t = leavePlace(t, prod, prod);
    expect(t).toEqual([inicio, caja]);
    expect(leavePlace(t, prod, inicio)).toEqual([]);
  });

  it('no crece sin fin', () => {
    let t: NavPlace[] = [];
    for (let i = 0; i < 100; i++) t = leavePlace(t, { kind: 'pantalla', module: 'm', section: `s${i}` }, { kind: 'pantalla', module: 'm', section: `s${i + 1}` });
    expect(t).toHaveLength(BACK_TRAIL_MAX);
  });
});

describe('qué hace «atrás»', () => {
  const base = { overlays: 0, trail: [] as NavPlace[], here: inicio, now: 10_000, exitArmedUntil: 0 };

  it('primero cierra lo abierto encima', () => {
    expect(backStep({ ...base, overlays: 1, here: caja, trail: [inicio] })).toEqual({ do: 'cerrar' });
  });

  it('luego vuelve a la pantalla anterior, saltando la actual repetida', () => {
    expect(backStep({ ...base, here: prod, trail: [inicio, caja, prod] })).toEqual({ do: 'ir', place: caja, trail: [inicio] });
    expect(backStep({ ...base, here: caja, trail: [pin] })).toEqual({ do: 'ir', place: pin, trail: [] });
  });

  it('sin pantalla anterior va a Inicio', () => {
    expect(backStep({ ...base, here: prod })).toEqual({ do: 'ir', place: inicio, trail: [] });
  });

  it('en Inicio: el primero avisa, el segundo a tiempo sale, uno tarde vuelve a avisar', () => {
    const first = backStep(base);
    expect(first).toEqual({ do: 'avisar-salida', until: 10_000 + EXIT_WINDOW_MS });
    const until = first.do === 'avisar-salida' ? first.until : 0;
    expect(backStep({ ...base, now: 11_000, exitArmedUntil: until })).toEqual({ do: 'salir' });
    expect(backStep({ ...base, now: until + 1, exitArmedUntil: until }).do).toBe('avisar-salida');
  });

  it('la flecha se ve fuera de Inicio o con algo abierto', () => {
    expect(showBackArrow(inicio, 0)).toBe(false);
    expect(showBackArrow(inicio, 1)).toBe(true);
    expect(showBackArrow(caja, 0)).toBe(true);
  });
});

describe('lo abierto encima', () => {
  it('cierra el último abierto primero y avisa los cambios', () => {
    const s = createBackStack();
    const closed: string[] = [];
    let changes = 0;
    s.subscribe(() => changes++);
    const offMenu = s.add(() => closed.push('menú'));
    s.add(() => closed.push('cámara'));
    expect(s.size()).toBe(2);
    expect(s.closeTop()).toBe(true);
    expect(closed).toEqual(['cámara']);
    offMenu();
    offMenu();
    expect(s.size()).toBe(1);
    expect(changes).toBe(3);
  });

  it('sin nada abierto no cierra nada', () => {
    expect(createBackStack().closeTop()).toBe(false);
  });
});
