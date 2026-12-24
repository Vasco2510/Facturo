// Recorre cada módulo y cada pantalla que ve el dueño y guarda una captura (bloque 197).
// Las pantallas salen de la propia navegación, así una pantalla nueva entra sola en el recorrido.
import { expect, test } from '@playwright/test';
import { axeScreen, newFindings, readAxeBase, writeAxeBase, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, followBrowserColorMode, goTo, slug } from './helpers';

test('todas las pantallas cargan sin errores, sin problemas de accesibilidad nuevos y quedan capturadas', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await followBrowserColorMode(page, info);

  const dir = `.cache/capturas/${info.project.name}`;
  const modulesNav = page.getByRole('navigation', { name: 'Módulos' });
  // En el celular la franja no muestra los módulos (bloque 233): se leen por su texto y se llega por el menú.
  const moduleLabels = (await page.locator('nav[aria-label="Módulos"] button').allTextContents()).map((t) => t.trim()).filter(Boolean);
  expect(moduleLabels.length).toBeGreaterThanOrEqual(4);

  let shots = 0;
  const axe: AxeFindings = {};
  // Inicio y el menú abierto (bloque 233).
  await page.getByRole('banner').getByRole('button', { name: 'Inicio', exact: true }).click();
  await page.screenshot({ path: `${dir}/0a-inicio.png`, fullPage: true, animations: 'disabled' });
  await axeScreen(page, 'Inicio', axe);
  await page.getByRole('button', { name: 'Menú' }).click();
  await expect(page.getByRole('dialog', { name: 'Menú' })).toBeVisible();
  await page.screenshot({ path: `${dir}/0b-menu.png`, animations: 'disabled' });
  await axeScreen(page, 'Menú', axe);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Menú' })).toHaveCount(0);
  shots += 2;
  for (const [m, moduleLabel] of moduleLabels.entries()) {
    await goTo(page, moduleLabel);
    const tabs = page.getByRole('navigation', { name: `Pantallas de ${moduleLabel}` });
    const sections = (await tabs.count()) ? (await tabs.getByRole('button').allInnerTexts()).map((t) => t.trim()) : [moduleLabel];
    for (const [s, section] of sections.entries()) {
      if (await tabs.count()) await tabs.getByRole('button', { name: section, exact: true }).click();
      await expect(page.locator('main')).toBeVisible();
      await page.waitForLoadState('networkidle');
      const name = `${m + 1}${String.fromCharCode(97 + s)}-${slug(moduleLabel)}-${slug(section)}`;
      await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true, animations: 'disabled' });
      shots++;
      await axeScreen(page, `${moduleLabel} › ${section}`, axe);
      expect(errors, `Error de JavaScript en ${moduleLabel} › ${section}`).toEqual([]);
    }
  }
  info.annotations.push({ type: 'capturas', description: `${shots} en ${dir}` });
  expect(shots).toBeGreaterThanOrEqual(20);

  const project = info.project.name;
  if (process.env.AXE_ACTUALIZAR) writeAxeBase(project, axe);
  const added = newFindings(readAxeBase(project), axe);
  info.annotations.push({ type: 'accesibilidad', description: `${Object.keys(axe).length} hallazgos (pantalla › regla)` });
  expect(added, `Problemas de accesibilidad nuevos en ${project}:\n${added.join('\n')}`).toEqual([]);
});
