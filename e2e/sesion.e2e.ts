// La sesión no se pierde (bloque 221): cerrar el navegador y volver = misma persona, misma pantalla, mismo carrito.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('cerrar el navegador y volver: sin PIN, en la misma pantalla y con el carrito', async ({ page, browser }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(1));
  await scan.press('Enter');
  await expect(page.locator('main')).toContainText('Arroz extra 1 kg');
  await goTo(page, 'Vitrina', 'Registrar');

  // «Cerrar el navegador»: lo que queda en el equipo (localStorage, IndexedDB) pasa a un navegador nuevo; la memoria
  // de la pestaña (sessionStorage) no.
  const saved = await page.context().storageState({ indexedDB: true });
  await page.context().close();
  const again = await browser.newContext({ ...info.project.use, storageState: saved });
  const page2 = await again.newPage();
  const errors = collectPageErrors(page2);
  await page2.goto('/');
  await expect(page2.getByRole('navigation', { name: 'Módulos' })).toBeVisible();
  await expect(page2.getByLabel('PIN')).toHaveCount(0);
  await expect(page2.getByRole('navigation', { name: 'Pantallas de Vitrina' }).getByRole('button', { name: 'Registrar', exact: true })).toHaveClass(/selected/);
  await goTo(page2, 'Caja');
  await expect(page2.locator('main')).toContainText('Arroz extra 1 kg');

  // «Cambiar de usuario» la cierra: al volver se pide el PIN.
  await page2.getByRole('button', { name: 'Cambiar de usuario' }).click();
  await page2.reload();
  await expect(page2.getByRole('button', { name: /Dueño/ })).toBeVisible();
  expect(errors).toEqual([]);
  await again.close();
});
