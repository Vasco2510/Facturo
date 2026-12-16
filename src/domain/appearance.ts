/**
 * Vitrina › Apariencia (bloque 140): la parte de la configuración que cambia la cara del sistema, separada del resto
 * para editarla como borrador con «Guardar», «Descartar cambios» y «Restaurar todo». Lógica pura y probada.
 * Los bloques 141–146 agregan aquí sus campos (temas, estilo, textos, ícono, versiones).
 */
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { DEFAULT_DARK_THEME, DEFAULT_THEME, sameTheme, type ColorMode, type Theme } from './theme';
import { DEFAULT_STYLE, sameStyle, type Style } from './style';
import { DEFAULT_TYPOGRAPHY, sameTypography, type Typography } from './typography';
import type { Sale } from './types';

/** Lo que se edita en Apariencia. */
export interface Appearance {
  /** Nombre visible en la cabecera y en el ticket (el mismo de Equipo › Configuración). */
  businessName: string;
  logo: string | null;
  /** Colores del modo claro. */
  theme: Theme;
  /** Colores del modo oscuro. */
  themeDark: Theme;
  colorMode: ColorMode;
  typography: Typography;
  /** Esquinas, densidad y botones de la Caja (bloque 142). */
  style: Style;
  /** Mensaje al pie del ticket. */
  ticketFooter: string;
}

export type AppearanceSectionId = 'marca' | 'colores' | 'letras' | 'estilo' | 'textos' | 'icono';

export interface AppearanceSection {
  id: AppearanceSectionId;
  label: string;
  /** Qué se cambia ahí, en una línea. */
  help: string;
  /** Bloque que la completa (se muestra «Pronto» con lo que ya existe). */
  pendingBlock?: number;
}

export const APPEARANCE_SECTIONS: readonly AppearanceSection[] = [
  { id: 'marca', label: 'Marca', help: 'Nombre visible y logo del negocio.' },
  { id: 'colores', label: 'Colores', help: 'Temas listos, modo claro u oscuro, y cada color (cabecera, botones, avisos) a tu gusto.' },
  { id: 'letras', label: 'Letras', help: 'Letra del texto y de los títulos, tamaño, grosor de los títulos y tamaño del total en la Caja.' },
  { id: 'estilo', label: 'Estilo', help: 'Esquinas, densidad y tamaño de los botones de la Caja.' },
  { id: 'textos', label: 'Textos', help: 'Mensajes del ticket y de la Caja.', pendingBlock: 144 },
  { id: 'icono', label: 'Ícono', help: 'Ícono de la pestaña y de la app instalada en el celular.', pendingBlock: 145 },
];

export function appearanceOf(s: Settings): Appearance {
  return { businessName: s.businessName, logo: s.logo, theme: { ...s.theme }, themeDark: { ...s.themeDark }, colorMode: s.colorMode, typography: { ...s.typography }, style: { ...s.style }, ticketFooter: s.ticketFooter };
}

/** La configuración con esta apariencia; el resto (RUC, balanza, teclas rápidas…) queda igual. */
export function withAppearance(s: Settings, a: Appearance): Settings {
  return { ...s, businessName: a.businessName, logo: a.logo, theme: { ...a.theme }, themeDark: { ...a.themeDark }, colorMode: a.colorMode, typography: { ...a.typography }, style: { ...a.style }, ticketFooter: a.ticketFooter };
}

/** Qué partes cambiaron respecto de lo guardado (para el aviso «Sin guardar: …»). Vacío = nada. */
export function appearanceChanges(saved: Appearance, draft: Appearance): string[] {
  const out: string[] = [];
  if (saved.businessName !== draft.businessName) out.push('nombre');
  if (saved.logo !== draft.logo) out.push('logo');
  if (!sameTheme(saved.theme, draft.theme) || !sameTheme(saved.themeDark, draft.themeDark)) out.push('colores');
  if (saved.colorMode !== draft.colorMode) out.push('modo');
  if (!sameTypography(saved.typography, draft.typography)) out.push('letras');
  if (!sameStyle(saved.style, draft.style)) out.push('estilo');
  if (saved.ticketFooter !== draft.ticketFooter) out.push('textos');
  return out;
}

export function sameAppearance(a: Appearance, b: Appearance): boolean {
  return appearanceChanges(a, b).length === 0;
}

/** «Descartar cambios»: vuelve a lo último guardado. */
export function discardAppearance(saved: Settings): Appearance {
  return appearanceOf(saved);
}

/**
 * «Restaurar todo»: la apariencia de fábrica (colores claros y oscuros, modo claro, letras, estilo, sin logo, pie del ticket por defecto).
 * El nombre del negocio se conserva: es un dato del negocio, no un adorno. Queda como borrador hasta «Guardar».
 */
export function restoredAppearance(current: Appearance): Appearance {
  return {
    businessName: current.businessName,
    logo: DEFAULT_SETTINGS.logo,
    theme: { ...DEFAULT_THEME },
    themeDark: { ...DEFAULT_DARK_THEME },
    colorMode: DEFAULT_SETTINGS.colorMode,
    typography: { ...DEFAULT_TYPOGRAPHY },
    style: { ...DEFAULT_STYLE },
    ticketFooter: DEFAULT_SETTINGS.ticketFooter,
  };
}

/** Venta de muestra para el ticket de la vista previa (no se guarda en ningún lado). */
export function sampleSale(cashier = 'Ana'): Sale {
  const lines = [
    { productId: 'muestra-1', barcode: '7750000000011', name: 'Arroz extra 1 kg', unitPriceCents: 480, quantity: 2, lineTotalCents: 960 },
    { productId: 'muestra-2', barcode: '7750000000028', name: 'Aceite vegetal 1 L', unitPriceCents: 1090, quantity: 1, lineTotalCents: 1090 },
  ];
  const total = lines.reduce((a, l) => a + l.lineTotalCents, 0);
  const subtotal = Math.round(total / 1.18);
  return {
    id: 'muestra',
    number: 12,
    createdAt: '2026-12-16T15:30:00Z',
    cashier,
    customer: null,
    lines,
    subtotalCents: subtotal,
    taxCents: total - subtotal,
    totalCents: total,
    payments: [{ method: 'efectivo', amountCents: total, receivedCents: 2500, changeCents: 2500 - total }],
    status: 'completed',
  };
}
