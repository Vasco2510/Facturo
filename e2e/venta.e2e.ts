// Venta de punta a punta en un navegador real (bloque 197): escanear → cobrar → la venta aparece en el historial.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('escanear dos productos, cobrar en efectivo y ver la venta en el historial', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'el flujo no depende del color: basta con los proyectos claros');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  // Bloque 209: la venta vacía dice qué hacer; «Cancelar venta» no aparece hasta que hay algo que cancelar.
  await expect(page.locator('.empty-cart')).toContainText('Pasa el producto por el lector');
  await expect(page.getByRole('button', { name: 'Cancelar venta' })).toHaveCount(0);

  const scan = page.getByLabel('Código de barras');
  await scan.fill(`2*${internalEAN13(1)}`); // 2 × Arroz extra 1 kg (S/ 4.80)
  await scan.press('Enter');
  await scan.fill(internalEAN13(7)); // Agua mineral 625 ml (S/ 1.50)
  await scan.press('Enter');

  await expect(page.getByRole('button', { name: 'Cancelar venta' })).toBeVisible();
  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: /Cobrar S\/\s?11\.10/ })).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar venta' }).click();
  await expect(page.getByText(/Venta #1 registrada/)).toBeVisible();
  // La boleta se abre sola al confirmar (bloque 249): se cierra con «Listo», como haría quien vende.
  await page.getByRole('button', { name: 'Listo', exact: true }).click();

  await goTo(page, 'Cuentas', 'Historial');
  await expect(page.locator('main')).toContainText('11.10');
  expect(errors).toEqual([]);
});

test('en la cámara: 5 iguales = una lectura + «5»; ▲ y ▼ ajustan de a uno (bloque 222)', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  await page.getByRole('button', { name: 'Escanear', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /Cámara/ })).toBeVisible();
  // La cámara falsa no lee códigos: se escribe en el campo de la Caja, como haría un lector USB con la cámara abierta.
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(1)); // Arroz extra 1 kg, S/ 4.80
  await scan.press('Enter');
  const qty = page.getByRole('group', { name: 'Cantidad de Arroz extra 1 kg' });
  await expect(qty.getByText('Último leído')).toBeVisible();
  await qty.getByRole('button', { name: 'Más' }).click();
  await qty.getByRole('button', { name: '5', exact: true }).click();
  await expect(qty.locator('output')).toHaveText('5');
  await qty.getByRole('button', { name: 'Sumar uno de Arroz extra 1 kg' }).click();
  await qty.getByRole('button', { name: 'Sumar uno de Arroz extra 1 kg' }).click();
  await qty.getByRole('button', { name: 'Restar uno de Arroz extra 1 kg' }).click();
  await expect(qty.locator('output')).toHaveText('6');
  await expect(qty).toContainText('28.80');
  // Bloque 223: la franja no pasa del 20 % del alto y la lista muestra lo leído, también lo no registrado.
  const strip = await page.locator('.camera-strip .camera-view').boundingBox();
  const viewport = page.viewportSize()!;
  expect(strip!.height).toBeLessThanOrEqual(viewport.height * 0.2);
  expect(strip!.height).toBeGreaterThan(viewport.height * 0.15);
  await scan.fill('7750000000999');
  await scan.press('Enter');
  const read = page.getByRole('list', { name: 'Lo leído' });
  await expect(read).toContainText('Código 7750000000999');
  await expect(read).toContainText('no registrado');
  await expect(read.getByRole('button', { name: 'Registrar' })).toBeVisible();
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/1b-caja-camara-cantidad.png`, animations: 'disabled' });
  await page.getByRole('dialog', { name: /Cámara/ }).getByRole('button', { name: 'Cobrar' }).click();
  await expect(page.getByRole('heading', { name: /Cobrar S\/\s?28\.80/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Inicio: «Escanear» abre la cámara de Caja y «Consultar precio» entra en modo consulta (bloque 224)', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await expect(page.getByRole('banner').getByRole('button', { name: 'Inicio', exact: true })).toHaveClass(/selected/);
  await page.getByRole('button', { name: 'Escanear', exact: true }).click();
  const camera = page.getByRole('dialog', { name: /Cámara/ });
  await expect(camera).toBeVisible();
  await expect(camera.getByRole('radio', { name: 'Vender' })).toHaveAttribute('aria-checked', 'true');
  await camera.getByRole('button', { name: 'Listo', exact: true }).click();
  await page.getByRole('banner').getByRole('button', { name: 'Inicio', exact: true }).click();
  await page.getByRole('navigation', { name: 'Accesos rápidos' }).getByRole('button', { name: 'Consultar precio' }).click();
  await expect(camera.getByRole('radio', { name: 'Consultar precio' })).toHaveAttribute('aria-checked', 'true');
  // El segundo botón se cambia en este equipo y queda guardado.
  await camera.getByRole('button', { name: 'Listo', exact: true }).click();
  await page.getByRole('banner').getByRole('button', { name: 'Inicio', exact: true }).click();
  await page.getByRole('button', { name: 'Cambiar el segundo botón' }).click();
  await page.getByRole('radio', { name: 'Registrar producto' }).click();
  await expect(page.locator('.home-actions').getByRole('button', { name: 'Registrar producto' })).toBeVisible();
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/inicio.png`, fullPage: true, animations: 'disabled' });
  expect(errors).toEqual([]);
});
