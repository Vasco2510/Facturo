/**
 * Pantalla Inicio (bloque 224): lo que se ve al entrar. Lógica pura: qué accesos rápidos le tocan a cada persona
 * según sus permisos, qué hace el segundo botón grande (preferencia de este equipo), el aviso «abre la cámara» que
 * Inicio deja para Caja y el resumen del día.
 */
import { visibleModules, type AppModule, type ModuleSection } from './access';
import type { KeyValueStore } from './cartStorage';
import { localDayKey } from './closing';
import type { PermissionSubject } from './permissions';
import type { Texts } from './texts';
import type { Cents, Sale } from './types';

/** Nombre del ícono (lucide) de cada acceso; la pantalla lo traduce al componente. */
export type HomeIcon = 'scan' | 'cart' | 'tag' | 'package' | 'plus' | 'receipt' | 'activity' | 'chart' | 'users' | 'grid';

export interface HomeTile {
  id: string;
  label: string;
  icon: HomeIcon;
  module: AppModule;
  section: ModuleSection;
  /** Para Caja: entrar con la cámara abierta en este modo. */
  camera?: CameraIntent;
}

/** Los accesos posibles, en orden. Cada uno aparece solo si la persona ve esa pantalla. */
const TILES: readonly HomeTile[] = [
  { id: 'vender', label: 'Vender', icon: 'cart', module: 'caja', section: 'vender' },
  { id: 'consultar', label: 'Consultar precio', icon: 'tag', module: 'caja', section: 'vender', camera: 'consultar' },
  { id: 'productos', label: 'Productos', icon: 'package', module: 'vitrina', section: 'productos' },
  { id: 'registrar', label: 'Registrar', icon: 'plus', module: 'vitrina', section: 'registrar' },
  { id: 'comprobantes', label: 'Comprobantes', icon: 'receipt', module: 'cuentas', section: 'comprobantes' },
  { id: 'movimiento', label: 'Movimiento del día', icon: 'activity', module: 'cuentas', section: 'movimiento' },
  { id: 'reportes', label: 'Reportes', icon: 'chart', module: 'finanzas', section: 'reportes' },
  { id: 'usuarios', label: 'Equipo', icon: 'users', module: 'equipo', section: 'usuarios' },
];

/** Cuántos accesos como mucho (el resto queda en «Ver todo»): la grilla no debe saturar. */
export const MAX_HOME_TILES = 7;

function sees(user: PermissionSubject | null | undefined, module: AppModule, section: ModuleSection, texts?: Pick<Texts, 'moduleNames'>): boolean {
  return visibleModules(user, texts).some((m) => m.id === module && m.sections.some((s) => s.id === section));
}

/**
 * Accesos rápidos de esta persona: los que puede abrir, hasta `MAX_HOME_TILES`, y al final «Ver todo» (la primera
 * pantalla que tenga, donde están los módulos de la cabecera). Consultar precio pide «consultar_precios» o «vender».
 */
export function homeTiles(user: PermissionSubject | null | undefined, texts?: Pick<Texts, 'moduleNames'>): HomeTile[] {
  const modules = visibleModules(user, texts);
  if (modules.length === 0) return [];
  const tiles = TILES.filter((t) => sees(user, t.module, t.section, texts)).slice(0, MAX_HOME_TILES);
  const first = modules[0];
  return [...tiles, { id: 'todo', label: 'Ver todo', icon: 'grid', module: first.id, section: first.sections[0].id }];
}

// ---- Abrir la cámara de Caja desde Inicio ----

export type CameraIntent = 'vender' | 'consultar';

/** Aviso de un solo uso en la pestaña: Inicio lo deja y Caja lo lee al montarse (como `OPEN_REVIEW_KEY`). */
export const CAMERA_INTENT_KEY = 'pos-app/open-camera';

export function leaveCameraIntent(store: KeyValueStore, intent: CameraIntent): void {
  try {
    store.setItem(CAMERA_INTENT_KEY, intent);
  } catch {
    /* sin almacenamiento: la cámara se abre a mano */
  }
}

/** Lee y borra el aviso; cualquier otro valor se ignora. */
export function takeCameraIntent(store: KeyValueStore): CameraIntent | null {
  try {
    const v = store.getItem(CAMERA_INTENT_KEY);
    if (v === null) return null;
    store.removeItem(CAMERA_INTENT_KEY);
    return v === 'vender' || v === 'consultar' ? v : null;
  } catch {
    return null;
  }
}

// ---- Vender un código leído fuera de la Caja (bloque 268) ----

/** La consulta de precio deja el código leído; Caja lo agrega al montarse (un solo uso, en la pestaña). */
export const SCAN_INTENT_KEY = 'pos-app/scan-code';

export function leaveScanIntent(store: KeyValueStore, code: string): void {
  try {
    store.setItem(SCAN_INTENT_KEY, code);
  } catch {
    /* sin almacenamiento: se vuelve a leer en la Caja */
  }
}

export function takeScanIntent(store: KeyValueStore): string | null {
  try {
    const v = store.getItem(SCAN_INTENT_KEY);
    if (v === null) return null;
    store.removeItem(SCAN_INTENT_KEY);
    return /^[\x21-\x7e]{3,48}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

// ---- Segundo botón grande (preferencia de este equipo) ----

export type SecondAction = 'vender' | 'consultar' | 'registrar';

export const SECOND_ACTIONS: readonly { id: SecondAction; label: string }[] = [
  { id: 'vender', label: 'Vender' },
  { id: 'consultar', label: 'Consultar precio' },
  { id: 'registrar', label: 'Registrar producto' },
];

export const SECOND_ACTION_KEY = 'pos-app/home-second';
export const DEFAULT_SECOND_ACTION: SecondAction = 'vender';

export function readSecondAction(store: KeyValueStore): SecondAction {
  try {
    const v = store.getItem(SECOND_ACTION_KEY);
    return SECOND_ACTIONS.some((a) => a.id === v) ? (v as SecondAction) : DEFAULT_SECOND_ACTION;
  } catch {
    return DEFAULT_SECOND_ACTION;
  }
}

export function writeSecondAction(store: KeyValueStore, action: SecondAction): void {
  try {
    store.setItem(SECOND_ACTION_KEY, action);
  } catch {
    /* sin almacenamiento: vale el de fábrica */
  }
}

/** A dónde lleva el segundo botón; si la persona no puede abrir esa pantalla, Vender; si tampoco, ninguno. */
export function secondButton(user: PermissionSubject | null | undefined, action: SecondAction, texts?: Pick<Texts, 'moduleNames'>): HomeTile | null {
  const pick = (id: SecondAction): HomeTile | null => {
    const t = TILES.find((x) => x.id === id);
    return t && sees(user, t.module, t.section, texts) ? { ...t, label: SECOND_ACTIONS.find((a) => a.id === id)!.label } : null;
  };
  return pick(action) ?? (action === 'vender' ? null : pick('vender'));
}

/** «Escanear»: abre la cámara de Caja; vende si puede, si no solo consulta. `null` = no ve Caja. */
export function scanButton(user: PermissionSubject | null | undefined, canSell: boolean, texts?: Pick<Texts, 'moduleNames'>): HomeTile | null {
  if (!sees(user, 'caja', 'vender', texts)) return null;
  return { id: 'escanear', label: 'Escanear', icon: 'scan', module: 'caja', section: 'vender', camera: canSell ? 'vender' : 'consultar' };
}

// ---- Resumen del día ----

export interface HomeSummary {
  salesCount: number;
  salesCents: Cents;
}

/** Ventas de hoy (día de Lima) sin las anuladas. */
export function homeSummary(sales: readonly Sale[], today: string, dayOf: (iso: string) => string = localDayKey): HomeSummary {
  let salesCount = 0;
  let salesCents = 0;
  for (const s of sales) {
    if (s.status === 'voided' || dayOf(s.createdAt) !== today) continue;
    salesCount += 1;
    salesCents += s.totalCents;
  }
  return { salesCount, salesCents };
}

/** Saludo según la hora de Lima (0–23). */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Buenos días';
  if (hour >= 12 && hour < 19) return 'Buenas tardes';
  return 'Buenas noches';
}
