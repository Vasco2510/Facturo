/**
 * Textos editables (bloque 144): lo que dice la app con palabras del negocio, sin programar. Se editan en
 * Vitrina › Apariencia › Textos. Cada texto tiene un largo máximo y, si se deja vacío, vuelve a su valor por defecto
 * (el nombre de la cabecera vuelve al nombre del negocio; un módulo, a su nombre de fábrica).
 * Lógica pura y probada.
 */
import type { AppModule } from './access';

/** Nombres de fábrica de los seis módulos (los mismos de `APP_MODULES`). */
export const DEFAULT_MODULE_NAMES: Readonly<Record<AppModule, string>> = {
  caja: 'Caja',
  vitrina: 'Vitrina',
  almacen: 'Almacén',
  cuentas: 'Cuentas',
  finanzas: 'Finanzas',
  equipo: 'Equipo',
};

export const MODULE_IDS = Object.keys(DEFAULT_MODULE_NAMES) as AppModule[];

export interface Texts {
  /** Nombre corto que se ve en la cabecera; vacío = el nombre del negocio. */
  headerName: string;
  /** Lo que dice la Caja con el carrito vacío. */
  cashGreeting: string;
  /** Línea debajo de los datos del negocio en el ticket (lema, horario…); vacío = nada. */
  ticketHeader: string;
  /** Redes o WhatsApp en el ticket; vacío = nada. */
  ticketSocial: string;
  /** Pie del ticket (cambios, condiciones…), debajo del agradecimiento; vacío = nada. */
  ticketNote: string;
  /** Nombre propio de cada módulo; el que falta o está vacío usa el de fábrica. */
  moduleNames: Partial<Record<AppModule, string>>;
}

export const DEFAULT_CASH_GREETING = 'Carrito vacío. Escanea un producto para empezar.';

export const DEFAULT_TEXTS: Texts = {
  headerName: '',
  cashGreeting: DEFAULT_CASH_GREETING,
  ticketHeader: '',
  ticketSocial: '',
  ticketNote: '',
  moduleNames: {},
};

/** Largos máximos (caracteres). El agradecimiento del ticket (`ticketFooter`, en Settings) admite 200. */
export const TEXT_LIMITS = {
  headerName: 40,
  cashGreeting: 80,
  ticketHeader: 80,
  ticketSocial: 60,
  ticketNote: 120,
  moduleName: 16,
} as const;

type TextKey = 'headerName' | 'cashGreeting' | 'ticketHeader' | 'ticketSocial' | 'ticketNote';

/** Para la pantalla y los mensajes de error. */
export const TEXT_FIELDS: readonly { key: TextKey; label: string; help: string; placeholder: string }[] = [
  { key: 'headerName', label: 'Nombre en la cabecera', help: 'Un nombre corto para la parte de arriba. Vacío = el nombre del negocio.', placeholder: 'El nombre del negocio' },
  { key: 'cashGreeting', label: 'Saludo de la Caja', help: 'Lo que se lee con el carrito vacío.', placeholder: DEFAULT_CASH_GREETING },
  { key: 'ticketHeader', label: 'Encabezado del ticket', help: 'Debajo del nombre y los datos del negocio: un lema o el horario.', placeholder: 'Ej.: Abierto de 7 a 22 h' },
  { key: 'ticketSocial', label: 'Redes o WhatsApp en el ticket', help: 'Para que te escriban o te sigan.', placeholder: 'Ej.: WhatsApp 987 654 321 · @bodegarosita' },
  { key: 'ticketNote', label: 'Pie del ticket', help: 'Al final del ticket, debajo del agradecimiento: cambios o condiciones.', placeholder: 'Ej.: Cambios dentro de 7 días con este ticket' },
];

const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);

/** Completa lo que falte (datos guardados antes del bloque 144 quedan como estaban: nada cambia a la vista). */
export function normalizeTexts(raw: unknown): Texts {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const names = (r.moduleNames && typeof r.moduleNames === 'object' ? r.moduleNames : {}) as Record<string, unknown>;
  const moduleNames: Partial<Record<AppModule, string>> = {};
  for (const id of MODULE_IDS) {
    const v = names[id];
    if (typeof v === 'string' && v.trim()) moduleNames[id] = v;
  }
  return {
    headerName: str(r.headerName, DEFAULT_TEXTS.headerName),
    cashGreeting: str(r.cashGreeting, DEFAULT_TEXTS.cashGreeting),
    ticketHeader: str(r.ticketHeader, DEFAULT_TEXTS.ticketHeader),
    ticketSocial: str(r.ticketSocial, DEFAULT_TEXTS.ticketSocial),
    ticketNote: str(r.ticketNote, DEFAULT_TEXTS.ticketNote),
    moduleNames,
  };
}

/** Sin espacios de más; los nombres de módulo vacíos o iguales al de fábrica se quitan (vuelven al de fábrica). */
export function trimTexts(t: Texts): Texts {
  const moduleNames: Partial<Record<AppModule, string>> = {};
  for (const id of MODULE_IDS) {
    const v = t.moduleNames[id]?.trim();
    if (v && v !== DEFAULT_MODULE_NAMES[id]) moduleNames[id] = v;
  }
  return {
    headerName: t.headerName.trim(),
    cashGreeting: t.cashGreeting.trim(),
    ticketHeader: t.ticketHeader.trim(),
    ticketSocial: t.ticketSocial.trim(),
    ticketNote: t.ticketNote.trim(),
    moduleNames,
  };
}

/** Primer problema de los textos (ya recortados) o null. */
export function textsProblem(t: Texts): string | null {
  const x = trimTexts(t);
  for (const f of TEXT_FIELDS) {
    const max = TEXT_LIMITS[f.key];
    if (x[f.key].length > max) return `${f.label}: hasta ${max} caracteres`;
  }
  const seen = new Map<string, AppModule>();
  for (const id of MODULE_IDS) {
    const name = moduleLabel(id, x);
    if (name.length > TEXT_LIMITS.moduleName) return `Nombre del módulo ${DEFAULT_MODULE_NAMES[id]}: hasta ${TEXT_LIMITS.moduleName} caracteres`;
    const k = name.toLocaleLowerCase('es');
    const other = seen.get(k);
    if (other) return `Los módulos ${DEFAULT_MODULE_NAMES[other]} y ${DEFAULT_MODULE_NAMES[id]} no pueden llamarse igual`;
    seen.set(k, id);
  }
  return null;
}

export function sameTexts(a: Texts, b: Texts): boolean {
  return JSON.stringify(trimTexts(a)) === JSON.stringify(trimTexts(b));
}

/** Nombre del módulo que se ve: el propio o el de fábrica. */
export function moduleLabel(id: AppModule, t: Pick<Texts, 'moduleNames'> | null | undefined): string {
  return t?.moduleNames[id]?.trim() || DEFAULT_MODULE_NAMES[id];
}

/** Nombre de la cabecera: el corto si lo hay, si no el del negocio. */
export function headerNameOf(s: { businessName: string; texts: Pick<Texts, 'headerName'> }): string {
  return s.texts.headerName.trim() || s.businessName.trim() || 'Mi Tienda';
}

/** Saludo de la Caja; vacío = el de fábrica. */
export function cashGreetingOf(t: Pick<Texts, 'cashGreeting'>): string {
  return t.cashGreeting.trim() || DEFAULT_CASH_GREETING;
}
