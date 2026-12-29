import { describe, expect, it } from 'vitest';
import {
  APPEARANCE_FILE_FORMAT,
  MAX_APPEARANCE_VERSIONS,
  addAppearanceVersion,
  appearanceDataOf,
  appearanceDiff,
  appearanceFileName,
  appearanceFileText,
  appearanceSaveNote,
  normalizeAppearanceVersions,
  readAppearanceFile,
  sameAppearanceData,
  withAppearanceData,
  type AppearanceVersion,
} from './appearanceVersions';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { THEME_PRESETS } from './theme';

const shop: Settings = { ...DEFAULT_SETTINGS, businessName: 'Bodega Rosita', ruc: '20100070970', address: 'Av. Lima 123' };
const blue = { ...shop, theme: { ...THEME_PRESETS[1].light }, themeDark: { ...THEME_PRESETS[1].dark } };
let n = 0;
const meta = (at: string, user = 'Ana') => ({ at, user, newId: () => `v${++n}` });

describe('historial de versiones', () => {
  it('el primer guardado deja también cómo estaba; sin cambios no agrega nada', () => {
    const list = addAppearanceVersion([], appearanceDataOf(shop), appearanceDataOf(blue), meta('2026-12-16T10:00:00Z'));
    expect(list.map((v) => v.reason)).toEqual(['guardado', 'inicial']);
    expect(list[0]).toMatchObject({ user: 'Ana', at: '2026-12-16T10:00:00Z' });
    expect(sameAppearanceData(list[0].appearance, appearanceDataOf(blue))).toBe(true);
    expect(sameAppearanceData(list[1].appearance, appearanceDataOf(shop))).toBe(true);
    expect(addAppearanceVersion(list, appearanceDataOf(blue), appearanceDataOf({ ...blue, businessName: 'Otro' }), meta('x'))).toBe(list);
  });

  it('guarda solo las últimas 15, la más nueva primero', () => {
    let list: AppearanceVersion[] = [];
    let prev = appearanceDataOf(shop);
    for (let i = 0; i < 20; i++) {
      const next = appearanceDataOf({ ...shop, ticketFooter: `Gracias ${i}` });
      list = addAppearanceVersion(list, prev, next, meta(`2026-12-16T10:${String(i).padStart(2, '0')}:00Z`));
      prev = next;
    }
    expect(list).toHaveLength(MAX_APPEARANCE_VERSIONS);
    expect(list[0].appearance.ticketFooter).toBe('Gracias 19');
    expect(list.at(-1)!.appearance.ticketFooter).toBe('Gracias 5');
  });

  it('volver a una versión es un guardado más, con la fecha de la versión', () => {
    const list = addAppearanceVersion([], appearanceDataOf(shop), appearanceDataOf(blue), meta('2026-12-16T10:00:00Z'));
    const back = addAppearanceVersion(list, appearanceDataOf(blue), list[1].appearance, { ...meta('2026-12-16T11:00:00Z', 'Dueño'), reason: 'restaurada', from: list[1].at });
    expect(back).toHaveLength(3);
    expect(back[0]).toMatchObject({ reason: 'restaurada', from: '2026-12-16T10:00:00Z', user: 'Dueño' });
    expect(appearanceSaveNote({ reason: 'restaurada', from: '2026-12-16T10:00:00Z' }, () => '16/12/26 05:00')).toBe('Apariencia: volvió a la versión del 16/12/26 05:00');
    expect(appearanceSaveNote({ reason: 'importada' }, String)).toContain('importada');
    expect(appearanceSaveNote(undefined, String)).toBeNull();
  });

  it('volver a una versión nunca cambia el nombre ni los datos del negocio', () => {
    const v = appearanceDataOf({ ...blue, businessName: 'Nombre viejo' });
    const out = withAppearanceData({ ...shop, businessName: 'Nombre nuevo' }, v);
    expect(out).toMatchObject({ businessName: 'Nombre nuevo', ruc: shop.ruc, address: shop.address, theme: blue.theme });
  });

  it('dice qué cambió entre versiones', () => {
    expect(appearanceDiff(appearanceDataOf(shop), appearanceDataOf({ ...blue, colorMode: 'oscuro' }))).toEqual(['colores', 'colores oscuros', 'modo']);
    expect(appearanceDiff(appearanceDataOf(shop), appearanceDataOf(shop))).toEqual([]);
  });

  it('migra versiones guardadas: descarta lo que no entiende y completa lo que falta', () => {
    const out = normalizeAppearanceVersions([
      { id: 'a', at: '2026-12-16T09:00:00Z', user: 'Ana', reason: 'raro', appearance: { theme: { primary: '#123456' } } },
      { id: 'b', at: '2026-12-16T10:00:00Z', user: 'Luis', reason: 'importada', appearance: {} },
      { id: 'c', at: 5 },
      null,
    ]);
    expect(out.map((v) => v.id)).toEqual(['b', 'a']);
    expect(out[1].reason).toBe('guardado');
    expect(out[1].appearance.theme.primary).toBe('#123456');
    expect(out[1].appearance.typography).toEqual(DEFAULT_SETTINGS.typography);
    expect(normalizeAppearanceVersions(undefined)).toEqual([]);
  });
});

describe('archivo .json', () => {
  it('exporta sin el nombre ni datos del negocio y se vuelve a leer igual', () => {
    const text = appearanceFileText(blue, '2026-12-16T12:00:00Z');
    expect(text).not.toContain('Bodega Rosita');
    expect(text).not.toContain(shop.ruc);
    expect(text).not.toContain('Av. Lima');
    expect(JSON.parse(text)).toMatchObject({ formato: APPEARANCE_FILE_FORMAT, version: 1 });
    const other: Settings = { ...DEFAULT_SETTINGS, businessName: 'Minimarket Lucho', ruc: '20100070970' };
    const res = readAppearanceFile(text, other);
    if ('error' in res) throw new Error(res.error);
    const applied = withAppearanceData(other, res.appearance);
    expect(applied).toMatchObject({ businessName: 'Minimarket Lucho', ruc: '20100070970', theme: blue.theme, themeDark: blue.themeDark });
  });

  it('nombre del archivo', () => {
    expect(appearanceFileName('Bodega Rosita & Cía.', '2026-12-16')).toBe('apariencia-bodega-rosita-cia-2026-12-16.json');
    expect(appearanceFileName('', '2026-12-16')).toBe('apariencia-tienda-2026-12-16.json');
  });

  const file = (apariencia: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ formato: APPEARANCE_FILE_FORMAT, version: 1, exportado: 'x', apariencia, ...extra });
  const err = (text: string) => {
    const r = readAppearanceFile(text, shop);
    return 'error' in r ? r.error : null;
  };

  it('acepta archivos de antes con partes que faltan (de fábrica, como la migración)', () => {
    const r = readAppearanceFile(file({ style: { corners: 'rectas' } }), shop);
    if ('error' in r) throw new Error(r.error);
    expect(r.appearance.style.corners).toBe('rectas');
    expect(r.appearance.theme).toEqual(DEFAULT_SETTINGS.theme);
  });

  it('rechaza basura con un mensaje claro', () => {
    expect(err('no es json')).toMatch(/json válido/);
    expect(err(JSON.stringify({ formato: 'otra-cosa', apariencia: {} }))).toMatch(/no es una apariencia/);
    expect(err(JSON.stringify([1, 2]))).toMatch(/no es una apariencia/);
    expect(err(file({}, { version: 99 }))).toMatch(/más nueva/);
    expect(err(file({}, { version: 'uno' }))).toMatch(/versión/);
    expect(err(file({}, { ruc: '20100070970' }))).toMatch(/Campo desconocido: ruc/);
    expect(err(file(null))).toMatch(/no trae la apariencia/);
    expect(err(file({ businessName: 'Otra tienda' }))).toMatch(/desconocido.*businessName/);
    expect(err(file({ ruc: '20100070970' }))).toMatch(/desconocido.*ruc/);
    expect(err(file({ theme: { primary: 'rojo' } }))).toMatch(/colores.*primary/);
    expect(err(file({ theme: { primary: '#ff0000', raro: '#000000' } }))).toMatch(/desconocido.*raro/);
    expect(err(file({ themeDark: 'oscuro' }))).toMatch(/colores oscuros/);
    expect(err(file({ colorMode: 'neon' }))).toMatch(/modo/);
    expect(err(file({ typography: { font: 'comic-sans' } }))).toMatch(/letras.*font/);
    expect(err(file({ style: { corners: 'picudas' } }))).toMatch(/estilo.*corners/);
    expect(err(file({ texts: { cashGreeting: 5 } }))).toMatch(/textos.*cashGreeting/);
    expect(err(file({ texts: { moduleNames: { inventado: 'X' } } }))).toMatch(/Módulo desconocido/);
    expect(err(file({ texts: { cashGreeting: 'x'.repeat(500) } }))).toMatch(/hasta/);
    expect(err(file({ logo: 'data:text/html;base64,PGh0bWw+' }))).toMatch(/logo/);
    expect(err(file({ ticketFooter: 12 }))).toMatch(/agradecimiento/);
    expect(err('x'.repeat(700_000))).toMatch(/demasiado grande/);
  });
});
