import { describe, expect, it } from 'vitest';
import { withAppearanceData } from '../domain/appearanceVersions';
import { THEME_PRESETS } from '../domain/theme';
import { LocalRepository, MemoryStore, migrateState } from './localRepository';

describe('repositorio local', () => {
  const make = () => {
    let i = 0;
    return new LocalRepository(new MemoryStore(), { newId: () => `id${++i}`, now: () => new Date('2026-12-16T15:00:00Z') });
  };

  it('cada guardado que cambia la apariencia deja una versión con quién; queda en la bitácora', async () => {
    const r = make();
    const base = await r.getSettings();
    await r.saveSettings({ ...base, address: 'Av. Lima 1' }, 'Ana');
    expect(await r.listAppearanceVersions()).toEqual([]);
    await r.saveSettings({ ...(await r.getSettings()), theme: { ...THEME_PRESETS[2].light } }, 'Ana');
    const list = await r.listAppearanceVersions();
    expect(list.map((v) => [v.reason, v.user])).toEqual([['guardado', 'Ana'], ['inicial', 'Ana']]);
    await r.saveSettings(withAppearanceData(await r.getSettings(), list[1].appearance), 'Dueño', { reason: 'restaurada', from: list[1].at });
    const after = await r.listAppearanceVersions();
    expect(after[0]).toMatchObject({ reason: 'restaurada', user: 'Dueño', from: list[1].at });
    expect((await r.getSettings()).theme).toEqual(base.theme);
    expect((await r.getSettings()).address).toBe('Av. Lima 1');
    const activity = await r.listActivity();
    expect(activity.some((a) => a.user === 'Dueño' && a.detail.startsWith('Apariencia: volvió a la versión del'))).toBe(true);
  });

  it('migración: datos de antes quedan sin versiones', () => {
    const m = migrateState({ version: 13, products: [], customers: [], sales: [], movements: [], users: [] });
    expect(m.appearanceVersions).toEqual([]);
  });
});
