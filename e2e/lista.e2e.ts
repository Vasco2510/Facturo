// Bloque 240: la lista de la venta (un código una sola vez, +1, −1 desde 2, papelera con confirmación, «Desechar»)
// y el «atrás» que no saca de Facturo (flecha de la cabecera y botón atrás del navegador/celular).
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('un código una vez por venta; +1, −1 desde 2 y papelera con confirmación', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  const cart = page.locator('ul.cart');

  await scan.fill(internalEAN13(1)); // Arroz extra 1 kg
  await scan.press('Enter');
  await scan.fill(internalEAN13(1)); // el mismo otra vez: no suma
  await scan.press('Enter');
  await expect(page.getByText(/ya está en la lista\. Para llevar otro, toca \+1/)).toBeVisible();
  const qty = cart.getByLabel('Cantidad de Arroz extra 1 kg');
  await expect(qty).toHaveValue('1');

  const minus = cart.getByRole('button', { name: 'Menos' });
  await expect(minus).toBeDisabled();
  await cart.getByRole('button', { name: /^\+1 / }).click();
  await expect(qty).toHaveValue('2');
  await expect(minus).toBeEnabled();
  await minus.click();
  await expect(qty).toHaveValue('1');

  await cart.getByRole('button', { name: 'Quitar Arroz extra 1 kg de la venta' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('¿Quitar Arroz extra 1 kg de la venta?');
  expect(await dialog.locator('p').evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/1c-caja-quitar.png`, animations: 'disabled' });
  await dialog.getByRole('button', { name: 'No' }).click();
  await expect(qty).toHaveValue('1');
  await cart.getByRole('button', { name: 'Quitar Arroz extra 1 kg de la venta' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Quitar' }).click();
  await expect(qty).toHaveCount(0);

  // Vaciada la venta, el mismo código se puede leer de nuevo.
  await scan.fill(internalEAN13(1));
  await scan.press('Enter');
  await expect(qty).toHaveValue('1');
  expect(errors).toEqual([]);
});

test('«Desechar» descarta un código no registrado leído por casualidad', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill('7750000000999');
  await scan.press('Enter');
  await expect(page.getByText('Código 7750000000999 no registrado.')).toBeVisible();
  await page.getByRole('button', { name: 'Desechar' }).click();
  await expect(page.getByText('Código 7750000000999 no registrado.')).toHaveCount(0);

  // En la cámara, en la lista de lo leído.
  await page.getByRole('button', { name: 'Escanear', exact: true }).click();
  await scan.fill('7750000000999');
  await scan.press('Enter');
  const read = page.getByRole('list', { name: 'Lo leído' });
  await expect(read).toContainText('Código 7750000000999');
  await read.getByRole('button', { name: 'Desechar el código 7750000000999' }).click();
  await expect(read).not.toContainText('7750000000999');
  expect(errors).toEqual([]);
});

test('«atrás» vuelve dentro de Facturo; en Inicio pide tocar otra vez para salir', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  const header = page.getByRole('banner');
  await expect(header.getByRole('button', { name: 'Atrás' })).toHaveCount(0); // en Inicio no hay flecha
  await goTo(page, 'Caja');
  await goTo(page, 'Vitrina', 'Productos');

  // La flecha vuelve a la pantalla anterior.
  await header.getByRole('button', { name: 'Atrás' }).click();
  await expect(page.getByLabel('Código de barras')).toBeVisible();

  // El botón atrás del navegador (el del celular) también, sin salir de la app.
  await page.goBack();
  await expect(header.getByRole('button', { name: 'Inicio', exact: true })).toHaveClass(/selected/);
  await page.goBack();
  await expect(page.getByRole('status').filter({ hasText: 'Toca atrás otra vez para salir de Facturo' })).toBeVisible();
  await expect(header).toBeVisible();

  // La cámara abierta se cierra con atrás, en vez de salir.
  await goTo(page, 'Caja');
  await page.getByRole('button', { name: 'Escanear', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /Cámara/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog', { name: /Cámara/ })).toHaveCount(0);
  await expect(page.getByLabel('Código de barras')).toBeVisible();
  expect(errors).toEqual([]);
});

test('«Más opciones» de la Caja: abre, se cierra con Escape y con atrás, y atender a otro cliente funciona', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(2)); // Azúcar rubia 1 kg
  await scan.press('Enter');
  const more = page.getByRole('button', { name: 'Más opciones' });
  const panel = page.getByRole('group', { name: 'Más opciones' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button').first()).toBeFocused(); // el foco entra a la primera opción
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/1d-caja-mas-opciones.png`, animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(more).toBeFocused();
  // «Atrás» del celular cierra el panel y no sale de la Caja.
  await more.click();
  await page.goBack();
  await expect(panel).toBeHidden();
  await expect(scan).toBeVisible();
  // Cancelar venta pide confirmación con el total.
  await page.getByRole('button', { name: 'Cancelar venta' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('¿Cancelar la venta de 1 producto');
  await page.getByRole('alertdialog').getByRole('button', { name: 'No' }).click();
  // Bloque 259: varios clientes a la vez. El primero queda arriba nombrado por su producto; se atiende a otro.
  await more.click();
  await panel.getByRole('button', { name: 'Atender a otro cliente' }).click();
  await expect(panel).toBeHidden();
  const bar = page.getByRole('navigation', { name: 'Clientes que se atienden a la vez' });
  await expect(bar.getByRole('button', { name: /Azúcar rubia/ })).toBeVisible();
  await expect(bar.getByRole('button', { name: /Cliente nuevo/ })).toHaveAttribute('aria-current', 'true');
  // El campo único también busca por nombre o tamaño: «arroz» y Enter suma el primero.
  await scan.fill('arroz');
  await expect(page.getByRole('list', { name: 'Productos encontrados' })).toBeVisible();
  await scan.press('Enter');
  await expect(page.locator('ul.cart')).toContainText(/Arroz/);
  await bar.getByRole('button', { name: 'Ver la lista de cada cliente' }).click();
  await expect(page.locator('#open-sales-detail')).toContainText('Azúcar rubia');
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/1e-caja-varios-clientes.png`, animations: 'disabled' });
  // Volver al primero: su lista vuelve al carrito y el del arroz queda arriba.
  await page.locator('#open-sales-detail').getByRole('button', { name: 'Atender' }).click();
  await expect(page.locator('ul.cart')).toContainText(/Azúcar rubia/);
  await expect(bar.getByRole('button', { name: /Arroz/ })).toBeVisible();
  expect(errors).toEqual([]);
});
