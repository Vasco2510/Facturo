// Bloque 166: Almacén › Resumen es la primera pantalla del módulo; sus botones llevan al detalle. Axe sin hallazgos;
// captura 3-almacen-resumen.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('Resumen del Almacén: cifras y atajos al detalle', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  await enterAsOwner(page);

  await goTo(page, 'Almacén', 'Resumen');
  await expect(page.getByRole('heading', { name: 'Resumen del almacén', level: 1 })).toBeVisible();
  for (const label of ['Valor del stock (a costo)', 'Se acaba en 7 días', 'Vencidos y por vencer', 'Sobrestock', 'Pedido de la semana'])
    await expect(page.locator('.stat-cards').getByText(label, { exact: true })).toBeVisible();
  await axeScreen(page, 'Resumen del almacén', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/3-almacen-resumen.png`, fullPage: true, animations: 'disabled' });

  await page.getByRole('button', { name: 'Ver el pedido de la semana' }).click();
  await expect(page.getByRole('heading', { name: 'Pedido de la semana', level: 1 })).toBeVisible();

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
