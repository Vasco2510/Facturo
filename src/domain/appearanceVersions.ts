/**
 * Versiones de la apariencia y archivo .json para pasarla a otra tienda (bloque 146). Lógica pura y probada.
 *
 * - Cada «Guardar» que cambia la apariencia deja una versión (las últimas 15, con quién y cuándo). Volver a una versión
 *   es un guardado más: deja su propia versión y su línea en la bitácora.
 * - El nombre del negocio no va en las versiones ni en el archivo: es un dato del negocio (como el RUC), no un adorno.
 *   Volver a una versión o importar un archivo nunca cambia el nombre, el RUC, la dirección, la balanza ni nada más.
 * - La importación es estricta: un campo desconocido o un valor que la app no reconoce se rechaza con un mensaje en
 *   español (no se «arregla» en silencio). Los campos que faltan se completan con los de fábrica, igual que la
 *   migración de la configuración (`normalizeSettings`), para aceptar archivos de versiones anteriores de la app.
 */
import { appearanceOf, withAppearance, type Appearance } from './appearance';
import { normalizeLogo } from './logo';
import { normalizeSettings, settingsProblem, trimSettings, type Settings } from './settings';
import { normalizeStyle } from './style';
import { MODULE_IDS, normalizeTexts } from './texts';
import { normalizeColorMode, normalizeHex, normalizeTheme } from './theme';
import { normalizeTypography } from './typography';

/** Lo que guarda una versión y lleva el archivo: la apariencia sin el nombre del negocio. */
export type AppearanceData = Omit<Appearance, 'businessName'>;

export const MAX_APPEARANCE_VERSIONS = 15;

/** De dónde salió la versión. «inicial» = cómo estaba antes del primer guardado con historial. */
export type AppearanceVersionReason = 'guardado' | 'restaurada' | 'importada' | 'inicial';

export const APPEARANCE_REASON_LABEL: Record<AppearanceVersionReason, string> = {
  guardado: 'Guardado',
  restaurada: 'Vuelta a una versión anterior',
  importada: 'Importada de un archivo',
  inicial: 'Como estaba antes',
};

export interface AppearanceVersion {
  id: string;
  at: string; // ISO
  user: string;
  reason: AppearanceVersionReason;
  /** Si es «restaurada»: fecha (ISO) de la versión a la que se volvió. */
  from?: string;
  appearance: AppearanceData;
}

/** Cómo se guarda la apariencia: un guardado normal, volver a una versión o importar un archivo. */
export interface AppearanceSaveOptions {
  reason?: Exclude<AppearanceVersionReason, 'inicial'>;
  /** Fecha (ISO) de la versión a la que se vuelve. */
  from?: string;
}

const KEYS: (keyof AppearanceData)[] = ['logo', 'theme', 'themeDark', 'colorMode', 'typography', 'style', 'ticketFooter', 'texts'];

export function appearanceDataOf(a: Appearance | Settings): AppearanceData {
  const full = appearanceOf({ ...normalizeSettings({}), ...a } as Settings);
  const { businessName: _name, ...data } = full;
  void _name;
  return data;
}

/** Misma apariencia (sin contar el nombre del negocio)? */
export function sameAppearanceData(a: AppearanceData, b: AppearanceData): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(a: AppearanceData): AppearanceData {
  return appearanceDataOf(trimSettings(normalizeSettings({ ...a, businessName: 'x' })));
}

/** La configuración con esta apariencia; el nombre del negocio y todos los datos del negocio quedan igual. */
export function withAppearanceData(s: Settings, data: AppearanceData): Settings {
  return withAppearance(s, { ...data, businessName: s.businessName });
}

/**
 * Lista nueva de versiones (la más nueva primero, como mucho `max`) tras guardar `next` sobre `prev`.
 * Si la apariencia no cambió, la lista queda igual. Si es el primer guardado con historial, también guarda
 * cómo estaba antes («inicial»), para poder volver a eso.
 */
export function addAppearanceVersion(
  list: AppearanceVersion[],
  prev: AppearanceData,
  next: AppearanceData,
  meta: { at: string; user: string; newId: () => string } & AppearanceSaveOptions,
  max = MAX_APPEARANCE_VERSIONS,
): AppearanceVersion[] {
  if (sameAppearanceData(prev, next)) return list;
  const out = [...list];
  if (out.length === 0) out.push({ id: meta.newId(), at: meta.at, user: meta.user, reason: 'inicial', appearance: canonical(prev) });
  const v: AppearanceVersion = { id: meta.newId(), at: meta.at, user: meta.user, reason: meta.reason ?? 'guardado', appearance: canonical(next) };
  if (v.reason === 'restaurada' && meta.from) v.from = meta.from;
  out.unshift(v);
  return out.slice(0, max);
}

const REASONS = Object.keys(APPEARANCE_REASON_LABEL) as AppearanceVersionReason[];

/** Migración: versiones guardadas (o ausentes) a la forma actual; descarta lo que no se entiende. */
export function normalizeAppearanceVersions(raw: unknown): AppearanceVersion[] {
  if (!Array.isArray(raw)) return [];
  const out: AppearanceVersion[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const v = r as Record<string, unknown>;
    if (typeof v.id !== 'string' || typeof v.at !== 'string' || typeof v.user !== 'string' || !v.appearance || typeof v.appearance !== 'object') continue;
    const reason = REASONS.includes(v.reason as AppearanceVersionReason) ? (v.reason as AppearanceVersionReason) : 'guardado';
    const version: AppearanceVersion = { id: v.id, at: v.at, user: v.user, reason, appearance: appearanceDataOf(normalizeSettings(v.appearance)) };
    if (typeof v.from === 'string') version.from = v.from;
    out.push(version);
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_APPEARANCE_VERSIONS);
}

const PART_LABEL: Record<keyof AppearanceData, string> = {
  logo: 'logo',
  theme: 'colores',
  themeDark: 'colores oscuros',
  colorMode: 'modo',
  typography: 'letras',
  style: 'estilo',
  ticketFooter: 'agradecimiento del ticket',
  texts: 'textos',
};

/** Qué cambia una versión respecto de otra («colores, letras»), para que se entienda cada fila del historial. */
export function appearanceDiff(a: AppearanceData, b: AppearanceData): string[] {
  const ca = canonical(a);
  const cb = canonical(b);
  return KEYS.filter((k) => JSON.stringify(ca[k]) !== JSON.stringify(cb[k])).map((k) => PART_LABEL[k]);
}

/** «16/12/26, 10:30» (hora del equipo). */
export function formatVersionDate(iso: string): string {
  return new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
}

/** Texto para la bitácora cuando no es un guardado normal (o null). */
export function appearanceSaveNote(opts: AppearanceSaveOptions | undefined, formatDate: (iso: string) => string): string | null {
  if (opts?.reason === 'restaurada') return `Apariencia: volvió a la versión${opts.from ? ` del ${formatDate(opts.from)}` : ' anterior'}`;
  if (opts?.reason === 'importada') return 'Apariencia: importada de un archivo .json';
  return null;
}

// ---------- Archivo .json ----------

export const APPEARANCE_FILE_FORMAT = 'facturo-apariencia';
export const APPEARANCE_FILE_VERSION = 1;
/** Tope del archivo: el logo es lo más pesado (400 000 caracteres como mucho). */
export const MAX_APPEARANCE_FILE_CHARS = 600_000;

export interface AppearanceFile {
  formato: typeof APPEARANCE_FILE_FORMAT;
  version: number;
  exportado: string; // ISO
  apariencia: AppearanceData;
}

/** El .json para pasar la apariencia a otra tienda (sin nombre, RUC ni ningún dato del negocio). */
export function appearanceFileText(a: Appearance | AppearanceData, now: string): string {
  const file: AppearanceFile = { formato: APPEARANCE_FILE_FORMAT, version: APPEARANCE_FILE_VERSION, exportado: now, apariencia: canonical(appearanceDataOf(a as Appearance)) };
  return JSON.stringify(file, null, 2);
}

/** «apariencia-bodega-rosita-2026-12-16.json» */
export function appearanceFileName(businessName: string, day: string): string {
  const slug = businessName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `apariencia-${slug || 'tienda'}-${day}.json`;
}

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Revisa un objeto contra lo que la app entiende: rechaza campos desconocidos y valores que la normalización
 * cambiaría (o sea, que no reconoce). `same` compara cada valor del archivo con el normalizado.
 */
function strictPart(raw: unknown, normalized: Record<string, unknown>, label: string, same: (k: string, rawValue: unknown) => boolean = (k, v) => v === normalized[k]): string | null {
  if (raw === undefined) return null;
  if (!isPlain(raw)) return `«${label}» no tiene la forma esperada`;
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in normalized)) return `Campo desconocido en «${label}»: ${k}`;
    if (!same(k, v)) return `Valor no válido en «${label}»: ${k}`;
  }
  return null;
}

/**
 * Lee el .json de apariencia. Devuelve la apariencia lista para poner sobre `current` con `withAppearanceData`
 * (que no toca el nombre ni los datos del negocio) o el primer error, en español.
 */
export function readAppearanceFile(text: string, current: Settings): { appearance: AppearanceData } | { error: string } {
  if (text.length > MAX_APPEARANCE_FILE_CHARS) return { error: 'El archivo es demasiado grande para ser una apariencia' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { error: 'El archivo no es un .json válido' };
  }
  if (!isPlain(parsed) || parsed.formato !== APPEARANCE_FILE_FORMAT) return { error: 'El archivo no es una apariencia de Facturo' };
  if (typeof parsed.version !== 'number' || !Number.isInteger(parsed.version) || parsed.version < 1) return { error: 'El archivo no dice su versión' };
  if (parsed.version > APPEARANCE_FILE_VERSION) return { error: 'El archivo viene de una versión más nueva de la app. Actualiza la app primero.' };
  for (const k of Object.keys(parsed)) if (!['formato', 'version', 'exportado', 'apariencia'].includes(k)) return { error: `Campo desconocido: ${k}` };
  const a = parsed.apariencia;
  if (!isPlain(a)) return { error: 'El archivo no trae la apariencia' };
  for (const k of Object.keys(a)) {
    if (k === 'businessName' || !(KEYS as string[]).includes(k)) return { error: `Campo desconocido en la apariencia: ${k}` };
  }

  // Cada parte: lo que trae debe ser exactamente algo que la app reconoce.
  if (a.logo !== undefined && a.logo !== null && normalizeLogo(a.logo) === null) return { error: 'El logo no es válido (debe ser un PNG de la app, de hasta 400 000 caracteres)' };
  if (a.colorMode !== undefined && normalizeColorMode(a.colorMode) !== a.colorMode) return { error: 'Valor no válido en «modo»' };
  if (a.ticketFooter !== undefined && typeof a.ticketFooter !== 'string') return { error: 'Valor no válido en «agradecimiento del ticket»' };
  const hex = (_k: string, v: unknown) => normalizeHex(v) !== null;
  const problem =
    strictPart(a.theme, normalizeTheme(a.theme) as unknown as Record<string, unknown>, 'colores', hex) ??
    strictPart(a.themeDark, normalizeTheme(a.themeDark) as unknown as Record<string, unknown>, 'colores oscuros', hex) ??
    strictPart(a.typography, normalizeTypography(a.typography) as unknown as Record<string, unknown>, 'letras') ??
    strictPart(a.style, normalizeStyle(a.style) as unknown as Record<string, unknown>, 'estilo') ??
    textsPartProblem(a.texts);
  if (problem) return { error: problem };

  // Lo que falta, de fábrica (como la migración); luego las mismas reglas que al guardar.
  const data = appearanceDataOf(normalizeSettings({ ...a, businessName: current.businessName }));
  const next = trimSettings(withAppearanceData(current, data));
  const rule = settingsProblem(next);
  if (rule) return { error: rule };
  return { appearance: appearanceDataOf(next) };
}

function textsPartProblem(raw: unknown): string | null {
  if (raw === undefined) return null;
  const norm = normalizeTexts(raw) as unknown as Record<string, unknown>;
  const base = strictPart(raw, norm, 'textos', (k, v) => (k === 'moduleNames' ? true : v === norm[k]));
  if (base) return base;
  const names = (raw as Record<string, unknown>).moduleNames;
  if (names === undefined) return null;
  if (!isPlain(names)) return 'Valor no válido en «textos»: moduleNames';
  for (const [k, v] of Object.entries(names)) {
    if (!(MODULE_IDS as readonly string[]).includes(k)) return `Módulo desconocido en «textos»: ${k}`;
    if (typeof v !== 'string') return `Valor no válido en «textos»: nombre del módulo ${k}`;
  }
  return null;
}
