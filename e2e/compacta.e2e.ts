// Bloque 265: la lista de la venta muestra el nombre corto; hasta 3 productos el tamaño normal, desde 4 se compacta
// para que entren 10 por pantalla (cada fila ≤ 10vh).
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('desde 4 productos la lista se compacta: cada fila ≤ 10vh', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  const cart = page.locator('ul.cart');
  const rows = cart.locator('li:not(.empty-cart)');
  const viewport = page.viewportSize()!.height;

  for (const i of [1, 2, 3]) {
    await scan.fill(internalEAN13(i));
    await scan.press('Enter');
  }
  await expect(rows).toHaveCount(3);
  await expect(cart).not.toHaveClass(/compact/);
  const normalHeight = (await rows.first().boundingBox())!.height;

  for (const i of [4, 5, 6, 7, 8, 9, 10]) {
    await scan.fill(internalEAN13(i));
    await scan.press('Enter');
  }
  await expect(rows).toHaveCount(10);
  await expect(cart).toHaveClass(/compact/);
  await expect(cart.locator('.line-name', { hasText: 'Galletas de soda x6' })).toBeVisible();
  for (const h of await rows.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) {
    expect(h).toBeLessThanOrEqual(viewport * 0.1 + 0.5);
  }
  expect((await rows.first().boundingBox())!.height).toBeLessThan(normalHeight);
  // Las 10 filas juntas caben en una pantalla.
  const first = (await rows.first().boundingBox())!;
  const last = (await rows.last().boundingBox())!;
  expect(last.y + last.height - first.y).toBeLessThanOrEqual(viewport);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/1d-caja-compacta.png`, animations: 'disabled' });
  const found: AxeFindings = {};
  await axeScreen(page, 'Caja con lista compacta', found);
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
