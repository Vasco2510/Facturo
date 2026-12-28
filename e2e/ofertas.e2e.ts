// Bloque 165: Almacén › Ofertas. Ofertas vigentes, sobrestock (en la tienda de prueba nada se vende todavía) y el
// evaluador: el agua sin costo lo pide; con costo y sin ventas → «No conviene». Axe sin hallazgos; captura 3-almacen-ofertas.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('Ofertas: sobrestock y evaluador de la promoción del proveedor', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  await enterAsOwner(page);

  await goTo(page, 'Almacén', 'Ofertas');
  await expect(page.getByRole('heading', { name: 'Ofertas', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sobrestock', level: 2 })).toBeVisible();
  await expect(page.getByText(/parados \(a costo\)|Nada sobra/)).toBeVisible();

  await page.getByRole('combobox', { name: 'Producto', exact: true }).selectOption({ label: 'Agua mineral 625 ml' });
  // Sin costo guardado lo pide; con S/ 1.00 y sin ventas todavía: no conviene.
  await expect(page.getByRole('alert')).toContainText('Escribe el costo por unidad');
  await page.getByLabel('Costo por unidad (S/)').fill('1.00');
  await expect(page.locator('.deal-result')).toContainText('No conviene');
  await expect(page.locator('.deal-result')).toContainText('No se vende');
  await page.getByLabel('Cajas que pagas').fill('5');
  await expect(page.getByRole('alert')).toContainText('Las cajas que se pagan deben ser menos');
  await page.getByLabel('Cajas que pagas').fill('2');
  await axeScreen(page, 'Ofertas', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/3-almacen-ofertas.png`, fullPage: true, animations: 'disabled' });

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
