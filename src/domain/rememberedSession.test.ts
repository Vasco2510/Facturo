import { describe, expect, it } from 'vitest';
import {
  clearRemembered,
  DEFAULT_REMEMBER_HOURS,
  parseRemembered,
  readRemembered,
  readRememberHours,
  REMEMBER_CHOICES,
  REMEMBER_PREF_KEY,
  rememberedStillValid,
  rememberLabel,
  serializeRemembered,
  startRemembered,
  touchRemembered,
  withNav,
  writeRemembered,
  writeRememberHours,
} from './rememberedSession';

function memStore() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
}

const t0 = new Date('2026-12-23T15:00:00Z');
const later = (ms: number) => new Date(t0.getTime() + ms);
const H = 3_600_000;

describe('sesión recordada', () => {
  it('vale dentro del plazo de inactividad y vence después', () => {
    const s = startRemembered('dueno', t0);
    expect(rememberedStillValid(s, later(11 * H), 12)).toBe(true);
    expect(rememberedStillValid(s, later(12 * H), 12)).toBe(true);
    expect(rememberedStillValid(s, later(12 * H + 1), 12)).toBe(false);
    expect(rememberedStillValid(s, later(2 * H), 1)).toBe(false);
    expect(rememberedStillValid(null, t0, 12)).toBe(false);
  });

  it('la actividad renueva el plazo, como mucho una vez por minuto', () => {
    const s = startRemembered('dueno', t0);
    expect(touchRemembered(s, later(30_000))).toBeNull();
    const t = touchRemembered(s, later(10 * H))!;
    expect(t.lastActive).toBe(later(10 * H).toISOString());
    expect(t.at).toBe(s.at);
    expect(rememberedStillValid(t, later(21 * H), 12)).toBe(true);
  });

  it('«No recordar» no cuenta plazo (vive en la memoria de la pestaña)', () => {
    expect(rememberedStillValid(startRemembered('x', t0), later(100 * H), 0)).toBe(true);
  });

  it('un reloj adelantado a propósito no estira la sesión', () => {
    const futuro = { ...startRemembered('x', t0), lastActive: later(5 * H).toISOString() };
    expect(rememberedStillValid(futuro, t0, 12)).toBe(false);
  });

  it('guarda la pantalla de cada módulo para volver donde estaba', () => {
    let s = startRemembered('dueno', t0);
    s = withNav(s, 'vitrina', 'registrar', later(1000));
    s = withNav(s, 'cuentas', 'historial', later(2000));
    expect(s.module).toBe('cuentas');
    expect(s.sections).toEqual({ vitrina: 'registrar', cuentas: 'historial' });
    expect(parseRemembered(serializeRemembered(s))).toEqual(s);
  });

  it('lo guardado roto o raro = sin sesión (se pide el PIN)', () => {
    expect(parseRemembered(null)).toBeNull();
    expect(parseRemembered('{malo')).toBeNull();
    expect(parseRemembered(JSON.stringify({ v: 2, userId: 'x', at: t0, lastActive: t0 }))).toBeNull();
    expect(parseRemembered(JSON.stringify({ v: 1, userId: 'x', at: 'ayer', lastActive: t0 }))).toBeNull();
    const ok = parseRemembered(JSON.stringify({ v: 1, userId: 'x', at: t0, lastActive: t0, module: 5, sections: { a: 1, b: 'c' } }));
    expect(ok).toEqual({ userId: 'x', at: t0.toISOString(), lastActive: t0.toISOString(), sections: { b: 'c' } });
  });

  it('escribir, leer y cerrar en uno o varios almacenes', () => {
    const a = memStore();
    const b = memStore();
    const s = startRemembered('dueno', t0);
    writeRemembered(a, s);
    writeRemembered(b, s);
    expect(readRemembered(a)).toEqual(s);
    clearRemembered(a, b);
    expect(readRemembered(a)).toBeNull();
    expect(readRemembered(b)).toBeNull();
  });
});

describe('plazo elegido en el equipo', () => {
  it('por defecto 12 horas; solo acepta las opciones de la lista', () => {
    const s = memStore();
    expect(readRememberHours(s)).toBe(DEFAULT_REMEMBER_HOURS);
    expect(readRememberHours(null)).toBe(12);
    writeRememberHours(s, 0);
    expect(s.data.get(REMEMBER_PREF_KEY)).toBe('0');
    expect(readRememberHours(s)).toBe(0);
    writeRememberHours(s, 72);
    expect(readRememberHours(s)).toBe(72);
    s.data.set(REMEMBER_PREF_KEY, '999');
    expect(readRememberHours(s)).toBe(12);
    s.data.set(REMEMBER_PREF_KEY, '');
    expect(readRememberHours(s)).toBe(12);
  });

  it('textos de cada opción', () => {
    expect(REMEMBER_CHOICES.map(rememberLabel)).toEqual(['No recordar (cerrar al salir)', '1 hora', '4 horas', '12 horas', '24 horas', '3 días']);
  });
});
