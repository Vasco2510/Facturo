// Bloque 162: Almacén › Estadísticas. Se vende un arroz en la caja y la pantalla lo pone primero en «Más vendidos»;
// «Menos vendidos» empieza por lo que no se vendió; la proyección (bloque 163) se ve abajo. Axe sin hallazgos; captura 3-almacen-estadisticas.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('Estadísticas: más y menos vendidos', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  await enterAsOwner(page);

  // Una venta de arroz.
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(1)); // Arroz extra 1 kg
  await scan.press('Enter');
  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Confirmar venta' }).click();
  await page.getByRole('button', { name: 'Listo' }).click();

  await goTo(page, 'Almacén', 'Estadísticas');
  await expect(page.getByRole('heading', { name: 'Estadísticas', level: 1 })).toBeVisible();
  const ranking = page.locator('table', { has: page.locator('caption', { hasText: 'Más vendidos por unidades' }) });
  await expect(ranking.getByRole('row').nth(1)).toContainText('Arroz extra 1 kg');
  // Bloque 163: la proyección (con poco historial en la tienda de prueba).
  await expect(page.getByRole('heading', { name: 'Proyección', level: 2 })).toBeVisible();
  await expect(page.getByText(/^Poco historial|^Confianza/)).toBeVisible();
  await axeScreen(page, 'Estadísticas', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/3-almacen-estadisticas.png`, fullPage: true, animations: 'disabled' });

  await page.getByRole('group', { name: 'Orden' }).getByRole('button', { name: 'Menos vendidos' }).click();
  const least = page.locator('table', { has: page.locator('caption', { hasText: 'Menos vendidos por unidades' }) });
  await expect(least.getByRole('row').nth(1)).not.toContainText('Arroz extra 1 kg');
  await expect(least.getByRole('row').nth(1).getByRole('cell').nth(3)).toHaveText('0');

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
