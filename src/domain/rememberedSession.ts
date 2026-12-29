/**
 * La sesión no se pierde (bloque 221). Si se cierra la app o el navegador, al volver se entra directo y en la misma
 * pantalla, sin escribir de nuevo el PIN, mientras no pase el plazo de inactividad elegido en ESTE equipo.
 *
 * Es una preferencia del equipo (no del negocio), como el sonido: el celular de un vendedor puede recordar menos que la
 * PC del dueño. «No recordar» = la sesión dura solo mientras la pestaña esté abierta (como antes del bloque 221).
 * «Bloquear» y «Cambiar de usuario» siempre la cierran. El PIN sigue siendo la barrera de este equipo: recordar la
 * sesión es una comodidad que el dueño puede apagar en Equipo › Configuración.
 */
import type { KeyValueStore } from './cartStorage';

export const REMEMBERED_SESSION_KEY = 'pos-app/remembered-session';
export const REMEMBER_PREF_KEY = 'pos-app/session-remember';

/** Horas de inactividad que se recuerda la sesión; 0 = no recordar (solo la pestaña abierta). */
export const REMEMBER_CHOICES = [0, 1, 4, 12, 24, 72] as const;
export type RememberHours = (typeof REMEMBER_CHOICES)[number];
export const DEFAULT_REMEMBER_HOURS: RememberHours = 12;

export function rememberLabel(h: RememberHours): string {
  if (h === 0) return 'No recordar (cerrar al salir)';
  if (h === 72) return '3 días';
  return h === 1 ? '1 hora' : `${h} horas`;
}

/** Cada cuánto como mucho se anota la actividad (no escribir en cada toque). */
export const TOUCH_EVERY_MS = 60_000;

export interface RememberedSession {
  userId: string;
  /** ISO: cuándo entró con su PIN. */
  at: string;
  /** ISO: última actividad; el plazo se cuenta desde aquí. */
  lastActive: string;
  /** Módulo y última pantalla de cada módulo, para volver donde estaba. */
  module?: string;
  sections?: Record<string, string>;
}

interface TextStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readRememberHours(store: TextStore | null | undefined): RememberHours {
  try {
    const raw = store?.getItem(REMEMBER_PREF_KEY) ?? '';
    const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
    return (REMEMBER_CHOICES as readonly number[]).includes(n) ? (n as RememberHours) : DEFAULT_REMEMBER_HOURS;
  } catch {
    return DEFAULT_REMEMBER_HOURS;
  }
}

export function writeRememberHours(store: TextStore | null | undefined, h: RememberHours): void {
  try {
    store?.setItem(REMEMBER_PREF_KEY, String(h));
  } catch {
    /* sin almacenamiento: queda el de fábrica */
  }
}

const isIso = (x: unknown): x is string => typeof x === 'string' && !Number.isNaN(Date.parse(x));
const isText = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 40;

export function serializeRemembered(s: RememberedSession): string {
  return JSON.stringify({ v: 1, ...s });
}

/** Lee lo guardado; cualquier cosa rara = sin sesión (se vuelve a pedir el PIN, nunca se adivina). */
export function parseRemembered(raw: string | null): RememberedSession | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    if (d?.v !== 1 || !isText(d.userId) || !isIso(d.at) || !isIso(d.lastActive)) return null;
    const out: RememberedSession = { userId: d.userId, at: d.at, lastActive: d.lastActive };
    if (isText(d.module)) out.module = d.module;
    if (d.sections && typeof d.sections === 'object' && !Array.isArray(d.sections)) {
      const sections = Object.fromEntries(Object.entries(d.sections as Record<string, unknown>).filter(([k, v]) => isText(k) && isText(v))) as Record<string, string>;
      if (Object.keys(sections).length) out.sections = sections;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * La sesión sigue valiendo si no pasó el plazo desde la última actividad. Con «No recordar» (0) el registro vive en
 * la memoria de la pestaña (sessionStorage), que el navegador borra al cerrarla: ahí no hay plazo que contar.
 * Una fecha de actividad en el futuro (reloj del equipo cambiado) tampoco vale.
 */
export function rememberedStillValid(s: RememberedSession | null, now: Date, hours: RememberHours): s is RememberedSession {
  if (!s) return false;
  if (hours === 0) return true;
  const idle = now.getTime() - Date.parse(s.lastActive);
  return idle >= -TOUCH_EVERY_MS && idle <= hours * 3_600_000;
}

export function startRemembered(userId: string, now: Date): RememberedSession {
  const at = now.toISOString();
  return { userId, at, lastActive: at };
}

/** Anota actividad, pero como mucho una vez por minuto (devuelve null si no hace falta escribir). */
export function touchRemembered(s: RememberedSession, now: Date): RememberedSession | null {
  return now.getTime() - Date.parse(s.lastActive) < TOUCH_EVERY_MS ? null : { ...s, lastActive: now.toISOString() };
}

/** Guarda la pantalla actual (y cuenta como actividad). */
export function withNav(s: RememberedSession, module: string, section: string, now: Date): RememberedSession {
  return { ...s, module, sections: { ...s.sections, [module]: section }, lastActive: now.toISOString() };
}

export function readRemembered(store: KeyValueStore): RememberedSession | null {
  try {
    return parseRemembered(store.getItem(REMEMBERED_SESSION_KEY));
  } catch {
    return null;
  }
}

export function writeRemembered(store: KeyValueStore, s: RememberedSession): void {
  try {
    store.setItem(REMEMBERED_SESSION_KEY, serializeRemembered(s));
  } catch {
    /* sin almacenamiento: la sesión dura lo que la pestaña */
  }
}

export function clearRemembered(...stores: KeyValueStore[]): void {
  for (const s of stores) {
    try {
      s.removeItem(REMEMBERED_SESSION_KEY);
    } catch {
      /* nada que borrar */
    }
  }
}
