import { minMarginProblem, normalizeMinMargin } from './margin';
import { normalizeQuickKeys, quickKeysProblem, type QuickKey } from './quickKeys';
import { DEFAULT_PRICING, normalizePricing, pricingProblem, type PricingConfig } from './suggestedPrice';
import { DEFAULT_LOOKUP, lookupProblem, normalizeLookup, type LookupSettings } from './productLookup';
import { DEFAULT_YAPE, normalizeYape, yapeProblem, type YapeSettings } from './yapeQr';
import { goalProblem, normalizeGoal } from './dailyGoal';
import { isValidRUC } from './customer';
import { normalizeLogo } from './logo';
import { DEFAULT_SCALE, normalizeScale, type ScaleConfig } from './scale';
import { DEFAULT_TYPOGRAPHY, normalizeTypography, type Typography } from './typography';
import { DEFAULT_STYLE, normalizeStyle, type Style } from './style';
import { DEFAULT_TEXTS, normalizeTexts, textsProblem, trimTexts, type Texts } from './texts';
import { DEFAULT_DARK_THEME, DEFAULT_THEME, normalizeColorMode, normalizeTheme, type ColorMode, type Theme } from './theme';

/**
 * Configuración del negocio, editable desde Admin › Configuración sin tocar código.
 * Los bloques de marca (colores, logo, tipografía) agregan sus campos aquí.
 */
export interface Settings {
  businessName: string;
  ruc: string; // vacío = sin RUC
  address: string;
  phone: string;
  ticketFooter: string;
  currency: 'PEN';
  /** Colores del modo claro. */
  theme: Theme;
  /** Colores del modo oscuro (bloque 141). */
  themeDark: Theme;
  /** Claro, oscuro o automático según el celular (bloque 141). Los datos de antes quedan en «claro». */
  colorMode: ColorMode;
  scale: ScaleConfig;
  typography: Typography;
  /** Esquinas, densidad y botones de la Caja (bloque 142). */
  style: Style;
  logo: string | null; // PNG reducido en data URL; en Supabase será una URL de Storage
  /** Meta de venta del día en céntimos, o null sin meta (bloque 73). */
  dailyGoalCents: number | null;
  /** Teclas rápidas de la caja (bloque 75). */
  quickKeys: QuickKey[];
  /** Margen mínimo en % para el aviso de margen bajo, o null (bloque 76). */
  minMarginPct: number | null;
  /** Textos editables: cabecera, saludo de la Caja, ticket y nombres de módulos (bloque 144). */
  texts: Texts;
  /** Margen objetivo por categoría y terminaciones de los precios sugeridos (bloque 156). */
  pricing: PricingConfig;
  /** Base pública de productos para el alta por escaneo, apagada por defecto (bloque 157). */
  lookup: LookupSettings;
  /** QR de Yape de la tienda (su texto), número y titular, para el cobro con Yape (bloque 266). */
  yape: YapeSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  businessName: 'Mi Tienda',
  ruc: '',
  address: '',
  phone: '',
  ticketFooter: '¡Gracias por su compra!',
  currency: 'PEN',
  theme: DEFAULT_THEME,
  themeDark: DEFAULT_DARK_THEME,
  colorMode: 'claro',
  scale: DEFAULT_SCALE,
  typography: DEFAULT_TYPOGRAPHY,
  style: DEFAULT_STYLE,
  logo: null,
  dailyGoalCents: null,
  quickKeys: [],
  minMarginPct: null,
  texts: DEFAULT_TEXTS,
  pricing: DEFAULT_PRICING,
  lookup: DEFAULT_LOOKUP,
  yape: DEFAULT_YAPE,
};

/** Completa con valores por defecto lo que falte (datos viejos o parciales) y descarta campos desconocidos. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (k: 'businessName' | 'ruc' | 'address' | 'phone' | 'ticketFooter') => (typeof r[k] === 'string' ? (r[k] as string) : (DEFAULT_SETTINGS[k] as string));
  return {
    businessName: str('businessName'),
    ruc: str('ruc'),
    address: str('address'),
    phone: str('phone'),
    ticketFooter: str('ticketFooter'),
    currency: 'PEN',
    theme: normalizeTheme(r.theme),
    themeDark: normalizeTheme(r.themeDark, DEFAULT_DARK_THEME),
    colorMode: normalizeColorMode(r.colorMode),
    scale: normalizeScale(r.scale),
    typography: normalizeTypography(r.typography),
    style: normalizeStyle(r.style),
    logo: normalizeLogo(r.logo),
    dailyGoalCents: normalizeGoal(r.dailyGoalCents),
    quickKeys: normalizeQuickKeys(r.quickKeys),
    minMarginPct: normalizeMinMargin(r.minMarginPct),
    texts: normalizeTexts(r.texts),
    pricing: normalizePricing(r.pricing),
    lookup: normalizeLookup(r.lookup),
    yape: normalizeYape(r.yape),
  };
}

export function trimSettings(s: Settings): Settings {
  return { ...s, businessName: s.businessName.trim(), ruc: s.ruc.trim(), address: s.address.trim(), phone: s.phone.trim(), ticketFooter: s.ticketFooter.trim(), texts: trimTexts(s.texts), quickKeys: s.quickKeys.map((k) => (k.label?.trim() ? { productId: k.productId, label: k.label.trim() } : { productId: k.productId })) };
}

export function settingsProblem(s: Settings): string | null {
  const t = trimSettings(s);
  if (!t.businessName) return 'El nombre del negocio es obligatorio';
  if (t.businessName.length > 60) return 'El nombre del negocio puede tener hasta 60 caracteres';
  if (t.ruc && !isValidRUC(t.ruc)) return 'RUC inválido (11 dígitos, empieza en 10, 15, 17 o 20)';
  if (t.phone && !/^\+?[\d\s-]{6,20}$/.test(t.phone)) return 'Teléfono inválido';
  if (t.ticketFooter.length > 200) return 'El agradecimiento del ticket puede tener hasta 200 caracteres';
  const texts = textsProblem(t.texts);
  if (texts) return texts;
  const goal = goalProblem(t.dailyGoalCents);
  if (goal) return goal;
  const keys = quickKeysProblem(t.quickKeys);
  if (keys) return keys;
  const margin = minMarginProblem(t.minMarginPct);
  if (margin) return margin;
  const pricing = pricingProblem(t.pricing);
  if (pricing) return pricing;
  const lookup = lookupProblem(t.lookup);
  if (lookup) return lookup;
  const yape = yapeProblem(t.yape);
  if (yape) return yape;
  return null;
}
