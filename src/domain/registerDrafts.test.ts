import { describe, expect, it } from 'vitest';
import { afterSave, editField, initialRegisterState, scanCode, skipDictation } from './productRegister';
import {
  agoText, draftForCode, draftOf, freshDrafts, quickDraft, quickFieldsOf, quickWorthKeeping, recoveredText, draftDetail, draftItemOf, draftTitle, draftWorthKeeping, MAX_REGISTER_DRAFTS, normalizeDrafts, readDrafts, REGISTER_DRAFTS_KEY,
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
    expect(readDrafts(st, new Date('2026-12-28T16:00:00Z'))).toEqual([d]);
    writeDrafts(st, []);
    expect(st.m.has(REGISTER_DRAFTS_KEY)).toBe(false);
    st.setItem(REGISTER_DRAFTS_KEY, '{roto');
    expect(readDrafts(st)).toEqual([]);
    const odd = normalizeDrafts([d, { id: 1 }, { ...d, id: 'b2', item: { ...d.item, step: 'volar' } }, { ...d, id: 'b3', item: { ...d.item, form: { name: 'Sal', unit: 'tonelada', price: 5 } } }]);
    expect(odd.map((x) => x.id)).toEqual(['b1', 'b3']);
    expect(odd[1].item.form).toMatchObject({ name: 'Sal', unit: 'und', price: '', brand: '' });
    expect(readDrafts(null)).toEqual([]);
  });

  it('un borrador por código: el mismo código lo reemplaza y se encuentra al volver a escanearlo', () => {
    const s = halfDone();
    const at = (d: string) => ({ at: d, user: 'Ana' });
    let list = upsertDraft([], draftOf(s, at('2026-12-20T10:00:00Z')));
    list = upsertDraft(list, draftOf({ ...s, form: { ...s.form, price: '1.70' } }, at('2026-12-21T10:00:00Z')));
    expect(list).toHaveLength(1);
    expect(draftForCode(list, '7750885012345')?.item.form.price).toBe('1.70');
    expect(draftForCode(list, '7750000000000')).toBeUndefined();
    expect(draftForCode(list, '')).toBeUndefined();
    expect(recoveredText(list[0], new Date('2026-12-28T10:00:00Z'))).toBe('Se recuperó lo que dejaste hace 7 días con este código.');
  });

  it('el alta rápida de la Caja usa el mismo borrador que Registrar', () => {
    const empty = { name: '', content: '', price: '', stock: '', category: '' };
    expect(quickWorthKeeping(empty)).toBe(false);
    const q = quickDraft('7751234567895', { ...empty, name: 'Jabón Dove original', content: 'Caja 90g' }, { at: '2026-12-21T17:38:00Z', user: 'Escobar' });
    expect(q).toMatchObject({ id: '7751234567895', item: { step: 'revisar', barcode: '7751234567895', form: { name: 'Jabón Dove original', content: 'Caja 90g', unit: 'und' } } });
    expect(quickFieldsOf(q)).toEqual({ name: 'Jabón Dove original', content: 'Caja 90g', price: '', stock: '', category: '' });
    // Lo que se dictó en Registrar no se pierde al seguir en la Caja.
    const fromRegister = draftOf(halfDone(), { at: '2026-12-20T10:00:00Z', user: 'Ana' });
    const merged = quickDraft(fromRegister.id, { ...quickFieldsOf(fromRegister), price: '1.80' }, { at: '2026-12-21T10:00:00Z', user: 'Ana' }, fromRegister);
    expect(merged.item.form).toMatchObject({ brand: 'Field', price: '1.80' });
    expect(merged.item.marks.price).toBe('editado');
    // Al leerlos de nuevo, restoreDraft deja todo listo en Registrar.
    expect(restoreDraft(initialRegisterState(), merged).form.price).toBe('1.80');
  });

  it('se olvidan a los 90 días y nunca hay dos con el mismo código', () => {
    const mk = (id: string, at: string): RegisterDraft => ({ id, updatedAt: at, user: 'A', item: draftItemOf(halfDone()) });
    const now = new Date('2026-12-28T00:00:00Z');
    expect(freshDrafts([mk('a', '2026-12-01T00:00:00Z'), mk('b', '2026-08-01T00:00:00Z')], now).map((d) => d.id)).toEqual(['a']);
    expect(normalizeDrafts([mk('a', '2026-12-01T00:00:00Z'), mk('a', '2026-12-05T00:00:00Z')]).map((d) => d.updatedAt)).toEqual(['2026-12-05T00:00:00Z']);
  });

  it('textos de tiempo', () => {
    const now = new Date('2026-12-28T15:00:00Z');
    expect(agoText('2026-12-28T15:00:20Z', now)).toBe('recién');
    expect(agoText('2026-12-28T12:00:00Z', now)).toBe('hace 3 h');
    expect(agoText('2026-12-27T15:00:00Z', now)).toBe('hace 1 día');
  });
});
