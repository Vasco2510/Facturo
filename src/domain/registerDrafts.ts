/**
 * Borradores de Vitrina › Registrar (bloque 271, pedido de V45C0): si se sale de la pantalla (otra opción del menú,
 * «atrás», se cierra la app) con un producto a medio llenar, lo escrito queda como borrador en este equipo y se retoma
 * desde la sección «Borradores». Se guarda mientras se escribe; al guardar el producto o al tocar «Descartar», se quita.
 *
 * Viven en el equipo (localStorage `pos-app/register-drafts`), no en la nube: son apuntes de quien está registrando.
 * La foto no viaja en el borrador (pesa demasiado); el resto de la ficha, sí.
 */
import { EMPTY_FORM, initialRegisterState, type RegisterForm, type RegisterState } from './productRegister';
import { productLabel } from './productProfile';

export const REGISTER_DRAFTS_KEY = 'pos-app/register-drafts';
export const MAX_REGISTER_DRAFTS = 30;

/** Lo del producto en curso (sin el contador de la sesión ni el error del momento). */
export type DraftItem = Pick<
  RegisterState,
  'step' | 'barcode' | 'codeSource' | 'scanWarning' | 'editingId' | 'codeChange' | 'fromLookup' | 'transcript' | 'form' | 'marks' | 'leftover' | 'warnings'
>;

export interface RegisterDraft {
  id: string;
  /** ISO: la última vez que se escribió algo. */
  updatedAt: string;
  user: string;
  item: DraftItem;
}

const FORM_KEYS = Object.keys(EMPTY_FORM) as (keyof RegisterForm)[];

/** ¿Hay algo que valga la pena guardar? Un código escaneado sin nada más no lo es (se vuelve a escanear en un segundo). */
export function draftWorthKeeping(state: RegisterState): boolean {
  if (state.step === 'escanear') return false;
  if (state.transcript.trim()) return true;
  return FORM_KEYS.some((k) => k !== 'unit' && String(state.form[k] ?? '').trim() !== '');
}

export function draftItemOf(state: RegisterState): DraftItem {
  const { step, barcode, codeSource, scanWarning, editingId, codeChange, fromLookup, transcript, form, marks, leftover, warnings } = state;
  return {
    step, barcode, codeSource, transcript, form: { ...form }, marks: { ...marks }, leftover: [...leftover], warnings: [...warnings],
    ...(scanWarning ? { scanWarning } : {}), ...(editingId ? { editingId } : {}), ...(codeChange ? { codeChange } : {}), ...(fromLookup ? { fromLookup } : {}),
  };
}

/** Pone o reemplaza el borrador (el más nuevo primero), con tope: se van los más viejos. */
export function upsertDraft(list: readonly RegisterDraft[], draft: RegisterDraft): RegisterDraft[] {
  return [draft, ...list.filter((d) => d.id !== draft.id)].slice(0, MAX_REGISTER_DRAFTS);
}

export const removeDraft = (list: readonly RegisterDraft[], id: string): RegisterDraft[] => list.filter((d) => d.id !== id);

/** Retoma un borrador en la pantalla, sin perder el contador de lo ya registrado en la sesión. */
export function restoreDraft(state: RegisterState, draft: RegisterDraft): RegisterState {
  return { ...initialRegisterState(), ...draft.item, form: { ...EMPTY_FORM, ...draft.item.form }, saved: state.saved };
}

/** Cómo se nombra en la lista: lo escrito, o el código, o el inicio del dictado. */
export function draftTitle(d: RegisterDraft): string {
  const f = d.item.form;
  if (f.name.trim()) return productLabel({ name: f.name.trim(), brand: f.brand.trim() || undefined, content: f.content.trim() || undefined });
  const said = d.item.transcript.trim();
  if (said) return `«${said.length > 40 ? `${said.slice(0, 40)}…` : said}»`;
  return d.item.barcode ? `Código ${d.item.barcode}` : 'Sin nombre';
}

const STEP_TEXT: Record<DraftItem['step'], string> = { escanear: 'por escanear', dictar: 'por dictar', revisar: 'por revisar' };

/** «Código 775… · precio S/ 3.50 · por revisar · hace 5 min». */
export function draftDetail(d: RegisterDraft, now: Date): string {
  const parts: string[] = [];
  if (d.item.barcode) parts.push(`Código ${d.item.barcode}`);
  if (d.item.form.price.trim()) parts.push(`precio S/ ${d.item.form.price.trim()}`);
  if (d.item.editingId) parts.push('completa uno que ya existe');
  parts.push(STEP_TEXT[d.item.step]);
  parts.push(agoText(d.updatedAt, now));
  return parts.join(' · ');
}

export function agoText(iso: string, now: Date): string {
  const min = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const days = Math.round(h / 24);
  return `hace ${days} día${days === 1 ? '' : 's'}`;
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const STEPS = new Set(['escanear', 'dictar', 'revisar']);
const FIELDS = new Set<string>([...FORM_KEYS]);

/** Lo guardado en el equipo: se queda con lo que tiene forma válida (nunca rompe la pantalla). */
export function normalizeDrafts(raw: unknown): RegisterDraft[] {
  if (!Array.isArray(raw)) return [];
  const out: RegisterDraft[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const d = x as RegisterDraft;
    const it = d.item as Partial<DraftItem> | undefined;
    if (!isStr(d.id) || !isStr(d.updatedAt) || !isStr(d.user) || !it || typeof it !== 'object') continue;
    if (!STEPS.has(it.step as string) || !isStr(it.barcode) || !isStr(it.transcript) || !it.form || typeof it.form !== 'object') continue;
    const form = { ...EMPTY_FORM };
    for (const k of FORM_KEYS) {
      const v = (it.form as unknown as Record<string, unknown>)[k];
      if (k === 'unit') form.unit = v === 'kg' ? 'kg' : 'und';
      else if (isStr(v)) form[k] = v;
    }
    const marks = Object.fromEntries(Object.entries(it.marks ?? {}).filter(([k, v]) => FIELDS.has(k) && isStr(v))) as DraftItem['marks'];
    out.push({
      id: d.id, updatedAt: d.updatedAt, user: d.user,
      item: {
        step: it.step as DraftItem['step'], barcode: it.barcode, codeSource: it.codeSource === 'interno' ? 'interno' : 'escaneo', transcript: it.transcript, form, marks,
        leftover: Array.isArray(it.leftover) ? it.leftover.filter(isStr) : [], warnings: Array.isArray(it.warnings) ? it.warnings.filter(isStr) : [],
        ...(isStr(it.scanWarning) ? { scanWarning: it.scanWarning } : {}), ...(isStr(it.editingId) ? { editingId: it.editingId } : {}),
        ...(it.codeChange && isStr(it.codeChange.from) && (it.codeChange.mode === 'replace' || it.codeChange.mode === 'extra') ? { codeChange: { mode: it.codeChange.mode, from: it.codeChange.from } } : {}),
        ...(it.fromLookup === true ? { fromLookup: true } : {}),
      },
    });
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_REGISTER_DRAFTS);
}

export function readDrafts(storage: Pick<Storage, 'getItem'> | null): RegisterDraft[] {
  try {
    return normalizeDrafts(JSON.parse(storage?.getItem(REGISTER_DRAFTS_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function writeDrafts(storage: Pick<Storage, 'setItem' | 'removeItem'> | null, list: readonly RegisterDraft[]): void {
  try {
    if (!list.length) storage?.removeItem(REGISTER_DRAFTS_KEY);
    else storage?.setItem(REGISTER_DRAFTS_KEY, JSON.stringify(list));
  } catch {
    /* sin espacio o modo privado: el borrador no se guarda, la pantalla sigue */
  }
}

