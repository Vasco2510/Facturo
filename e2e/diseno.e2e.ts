// Componentes de Facturo (bloque 202): el catálogo `diseno.html` pasa axe SIN hallazgos en claro y oscuro, con la
// tabla ordenada, el monto corregido al salir y los dos diálogos abiertos; deja capturas en .cache/capturas/.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors } from './helpers';

test('el catálogo de componentes pasa axe y funciona', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  const modo = info.project.name.includes('oscuro') ? 'oscuro' : 'claro';
  const shot = (n: string) => page.screenshot({ path: `.cache/capturas/${info.project.name}/9-diseno-${n}.png`, fullPage: true, animations: 'disabled' });
  await page.goto(`/diseno.html?modo=${modo}`);
  await expect(page.getByRole('heading', { name: 'Catálogo de componentes' })).toBeVisible();
  const found: AxeFindings = {};
  await axeScreen(page, 'Catálogo', found);
  await shot('catalogo');
  // Bloque 206: el logotipo usa Manrope 800 servida por la app (sin internet) y se captura aparte.
  await expect(page.getByText('Hecho con Facturo')).toBeVisible();
  expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('800 16px Manrope'); })).toBe(true);
  await page.locator('.facturo-logo').screenshot({ path: `.cache/capturas/${info.project.name}/9-diseno-marca.png`, animations: 'disabled' });

  const precio = page.getByLabel('Precio de venta');
  await precio.fill('12,5');
  await precio.blur();
  await expect(precio).toHaveValue('12.50');
  await expect(page.getByText('Guardado: 1250 céntimos')).toBeVisible();
  await precio.fill('');
  await precio.blur();
  await expect(precio).toHaveAttribute('aria-invalid', 'true');
  await axeScreen(page, 'Monto con error', found);

  const tabla = page.getByRole('table', { name: 'Productos de muestra' });
  await tabla.getByRole('button', { name: 'Precio' }).click();
  await expect(tabla.getByRole('columnheader', { name: 'Precio' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(tabla.getByRole('row').nth(1)).toContainText('Fideos');
  await tabla.getByRole('button', { name: 'Precio' }).click();
  await expect(tabla.getByRole('row').nth(1)).toContainText('Aceite');
  await axeScreen(page, 'Tabla ordenada', found);

  await page.getByRole('button', { name: 'Anular venta' }).click();
  const d = page.getByRole('dialog', { name: '¿Anular la venta B001-120?' });
  await expect(d).toBeVisible();
  await expect(d.getByRole('button', { name: 'Volver' })).toBeFocused();
  await axeScreen(page, 'Confirmar peligro', found);
  await shot('confirmar');
  await d.getByRole('button', { name: 'Anular' }).click();
  await expect(page.getByText('Última confirmación: anular')).toBeVisible();

  await page.getByRole('button', { name: 'Cerrar caja' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Última confirmación: anular')).toBeVisible();

  expect(Object.entries(found).map(([k, v]) => `${k} (${v.impact}, ${v.nodes}): ${v.help}`)).toEqual([]);
  expect(errors).toEqual([]);
});
