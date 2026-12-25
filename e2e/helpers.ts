// Ayudas compartidas de las pruebas en navegador (bloque 197).
import { expect, type Page, type TestInfo } from '@playwright/test';

export const PIN = '123456'; // bloque 246: 6 dígitos

/** Abre la app en un equipo nuevo (sin datos) y entra como el dueño creando su PIN. */
export async function enterAsOwner(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: /Dueño/ }).click();
  await page.getByLabel('PIN nuevo').fill(PIN);
  await page.getByLabel('Repite el PIN').fill(PIN);
  await page.getByRole('button', { name: 'Guardar PIN' }).click();
  await expect(page.getByRole('button', { name: 'Menú' })).toBeVisible();
}

/** Abre el menú de la app (bloque 233) y toca una opción. */
export async function fromMenu(page: Page, label: string): Promise<void> {
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.getByRole('dialog', { name: 'Menú' }).getByRole('button', { name: label }).click();
}

/** En los proyectos oscuros, pone Apariencia en «Automático» para que mande el modo del navegador. */
export async function followBrowserColorMode(page: Page, info: TestInfo): Promise<void> {
  if (info.project.use.colorScheme !== 'dark') return;
  await goTo(page, 'Vitrina', 'Apariencia');
  await page.getByRole('navigation', { name: 'Secciones de Apariencia' }).getByRole('button', { name: 'Colores' }).click();
  await page.getByRole('group', { name: 'Modo claro u oscuro' }).getByRole('button', { name: 'Automático' }).click();
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Guardar', exact: true })).toBeDisabled();
}

/** Va a un módulo y, si se da, a una de sus pantallas. */
export async function goTo(page: Page, moduleLabel: string, sectionLabel?: string): Promise<void> {
  // En pantallas anchas los módulos están en la franja; en el celular, en el menú (bloque 233).
  const tab = page.getByRole('navigation', { name: 'Módulos' }).getByRole('button', { name: moduleLabel, exact: true });
  if (await tab.isVisible()) await tab.click();
  else {
    await page.getByRole('button', { name: 'Menú' }).click();
    await page.getByRole('dialog', { name: 'Menú' }).getByRole('navigation', { name: 'Ir a' }).getByRole('button', { name: moduleLabel, exact: true }).click();
  }
  if (!sectionLabel) return;
  const tabs = page.getByRole('navigation', { name: `Pantallas de ${moduleLabel}` });
  if (await tabs.count()) await tabs.getByRole('button', { name: sectionLabel, exact: true }).click();
}

/** Nombre de archivo seguro: «Cargar mi tienda» → «cargar-mi-tienda». */
export function slug(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Junta los errores de JavaScript que la página no atrapó: una pantalla que se cae no debe pasar en silencio. */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => void d.dismiss());
  return errors;
}
