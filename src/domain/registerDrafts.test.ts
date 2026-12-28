import { describe, expect, it } from 'vitest';
import { afterSave, editField, initialRegisterState, scanCode, skipDictation } from './productRegister';
import {
  agoText, draftDetail, draftItemOf, draftTitle, draftWorthKeeping, MAX_REGISTER_DRAFTS, normalizeDrafts, readDrafts, REGISTER_DRAFTS_KEY,
  removeDraft, restoreDraft, upsertDraft, writeDrafts, type RegisterDraft,
} from './registerDrafts';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

function halfDone() {
  let s = scanCode(initialRegisterState(), '7750885012345', [], []);
  s = skipDictation(s);
  s = editField(s, 'name', 'Galleta soda');
  s = editField(s, 'brand', 'Field');
  return editField(s, 'price', '1.50');
}

describe('borradores de Registrar (bloque 271)', () => {
  it('solo vale la pena guardar si hay algo escrito o dictado', () => {
    expect(draftWorthKeeping(initialRegisterState())).toBe(false);
    const scanned = scanCode(initialRegisterState(), '7750885012345', [], []);
    expect(draftWorthKeeping(scanned)).toBe(false);
    expect(draftWorthKeeping({ ...scanned, transcript: 'galleta soda field' })).toBe(true);
    expect(draftWorthKeeping(halfDone())).toBe(true);
  });

  it('se guarda, se retoma igual y conserva el contador de la sesión', () => {
    const s = halfDone();
    const d: RegisterDraft = { id: 'b1', updatedAt: '2026-12-28T15:00:00Z', user: 'Ana', item: draftItemOf({ ...s, error: 'x' }) };
    expect(d.item).not.toHaveProperty('saved');
    expect(d.item).not.toHaveProperty('error');
    const session = afterSave(initialRegisterState(), { id: 'p9', name: 'Arroz' });
    const back = restoreDraft(session, d);
    expect(back.step).toBe('revisar');
    expect(back.form).toMatchObject({ name: 'Galleta soda', brand: 'Field', price: '1.50' });
    expect(back.marks.price).toBe('editado');
    expect(back.saved).toEqual(session.saved);
    expect(draftTitle(d)).toBe('Galleta soda Field');
    expect(draftDetail(d, new Date('2026-12-28T15:05:00Z'))).toBe('Código 7750885012345 · precio S/ 1.50 · por revisar · hace 5 min');
  });

  it('lista: el más nuevo primero, reemplaza el mismo id, tope y quitar', () => {
    const mk = (id: string, at: string): RegisterDraft => ({ id, updatedAt: at, user: 'A', item: draftItemOf(halfDone()) });
    let list = upsertDraft([], mk('a', '1'));
    list = upsertDraft(list, mk('b', '2'));
    list = upsertDraft(list, mk('a', '3'));
    expect(list.map((d) => [d.id, d.updatedAt])).toEqual([['a', '3'], ['b', '2']]);
    expect(removeDraft(list, 'a').map((d) => d.id)).toEqual(['b']);
    for (let i = 0; i < 40; i++) list = upsertDraft(list, mk(`x${i}`, String(i)));
    expect(list).toHaveLength(MAX_REGISTER_DRAFTS);
    expect(list[0].id).toBe('x39');
  });

  it('se guarda en el equipo y lo dañado se descarta sin romper la pantalla', () => {
    const st = memory();
    const d: RegisterDraft = { id: 'b1', updatedAt: '2026-12-28T15:00:00Z', user: 'Ana', item: draftItemOf(halfDone()) };
    writeDrafts(st, [d]);
    expect(readDrafts(st)).toEqual([d]);
    writeDrafts(st, []);
    expect(st.m.has(REGISTER_DRAFTS_KEY)).toBe(false);
    st.setItem(REGISTER_DRAFTS_KEY, '{roto');
    expect(readDrafts(st)).toEqual([]);
    const odd = normalizeDrafts([d, { id: 1 }, { ...d, id: 'b2', item: { ...d.item, step: 'volar' } }, { ...d, id: 'b3', item: { ...d.item, form: { name: 'Sal', unit: 'tonelada', price: 5 } } }]);
    expect(odd.map((x) => x.id)).toEqual(['b1', 'b3']);
    expect(odd[1].item.form).toMatchObject({ name: 'Sal', unit: 'und', price: '', brand: '' });
    expect(readDrafts(null)).toEqual([]);
  });

  it('textos de tiempo', () => {
    const now = new Date('2026-12-28T15:00:00Z');
    expect(agoText('2026-12-28T15:00:20Z', now)).toBe('recién');
    expect(agoText('2026-12-28T12:00:00Z', now)).toBe('hace 3 h');
    expect(agoText('2026-12-27T15:00:00Z', now)).toBe('hace 1 día');
  });
});
