import { themeToCssVars, type Theme } from '../domain/theme';
import { typographyToCssVars, type Typography } from '../domain/typography';

/** Aplica los colores de la marca a toda la app (variables CSS en :root) y al color de la barra del navegador. */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(themeToCssVars(theme))) root.style.setProperty(k, v);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.primary);
}

/** Aplica fuente y tamaño base a toda la app. */
export function applyTypography(t: Typography, root: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(typographyToCssVars(t))) root.style.setProperty(k, v);
}
