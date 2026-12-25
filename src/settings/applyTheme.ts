import { isDarkTheme, themeToCssVars, type Theme } from '../domain/theme';
import { styleToCssVars, type Style } from '../domain/style';
import { styleSurfaceVars, themeSurfaceVars } from '../domain/surface';
import { scanFlashVars } from '../domain/scanFlash';
import { shadcnCssVars } from '../domain/shadcnBridge';
import { stateCssVars } from '../domain/designTokens';
import { typographyToCssVars, type Typography } from '../domain/typography';

/** Aplica los colores de la marca a toda la app (variables CSS en :root) y al color de la barra del navegador. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(themeToCssVars(theme))) root.style.setProperty(k, v);
  for (const [k, v] of Object.entries(themeSurfaceVars(theme))) root.style.setProperty(k, v); // bloque 179
  for (const [k, v] of Object.entries(scanFlashVars())) root.style.setProperty(k, v); // bloque 231
  for (const [k, v] of Object.entries(shadcnCssVars(theme))) root.style.setProperty(k, v); // bloque 200: tokens shadcn
  for (const [k, v] of Object.entries(stateCssVars(theme))) root.style.setProperty(k, v); // bloque 205: estados
  // Para que los controles del navegador (casillas, listas, barras) también vayan en claro u oscuro.
  root.style.setProperty('color-scheme', isDarkTheme(theme) ? 'dark' : 'light');
  root.dataset.colorMode = isDarkTheme(theme) ? 'oscuro' : 'claro'; // bloque 201: variante `dark:` de Tailwind
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.primary);
}

/** Aplica fuente y tamaño base a toda la app. */
export function applyTypography(t: Typography, root: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(typographyToCssVars(t))) root.style.setProperty(k, v);
}

/** Aplica esquinas, densidad y tamaño de los botones de la Caja (bloque 142). */
export function applyStyle(s: Style, root: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(styleToCssVars(s))) root.style.setProperty(k, v);
  for (const [k, v] of Object.entries(styleSurfaceVars(s))) root.style.setProperty(k, v); // bloque 179
}

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** ¿El celular o la computadora tiene elegido el modo oscuro? (false si el navegador no lo dice) */
export function prefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches;
}

/** Avisa cuando el equipo cambia entre claro y oscuro (para el modo automático). Devuelve cómo dejar de escuchar. */
export function watchPrefersDark(onChange: (dark: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia(DARK_QUERY);
  const listener = (e: MediaQueryListEvent) => onChange(e.matches);
  mq.addEventListener?.('change', listener);
  return () => mq.removeEventListener?.('change', listener);
}
