// Carrito en vivo (bloque 255): la caja muestra un QR pequeño; el celular del cliente abre el enlace sin ingresar,
// ve cada producto que se pasa y, al confirmar la venta, «Venta confirmada» con el enlace de su boleta.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('QR en vivo: el cliente ve la compra mientras se pasa y confirmada', async ({ page, context }, info) => {
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(7)); // Agua mineral 625 ml
  await scan.press('Enter');

  const qr = page.getByRole('img', { name: 'QR de la compra en vivo' }).filter({ visible: true }).first();
  await expect(qr).toBeVisible();
  const link = await page.getByRole('link', { name: 'Abrir' }).filter({ visible: true }).first().getAttribute('href');
  expect(link).toMatch(/\/#vivo=[A-Za-z0-9_-]{22}$/);
  const found: AxeFindings = {};
  await axeScreen(page, 'Caja con QR en vivo', found);

  const client = await context.newPage();
  await client.goto(link!);
  await expect(client.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(client.getByRole('list', { name: 'Productos' })).toContainText('Agua mineral 625 ml');
  await expect(client.locator('main')).not.toContainText('¿Quién entra?');
  await expect(client.getByText(/se borra en \d+ min si la venta no se confirma/)).toBeVisible();
  // Bloque 260: se avisa al cliente qué se registra y la caja ve qué celular abrió el enlace.
  await expect(client.getByText(/se registra el modelo de tu celular/)).toBeVisible();
  await expect(page.getByText(/Lo abrió: /).filter({ visible: true }).first()).toBeVisible({ timeout: 25_000 });

  // Se pasa otro producto: el cliente lo ve solo, sin recargar.
  await scan.fill(internalEAN13(1)); // Arroz extra 1 kg
  await scan.press('Enter');
  await expect(client.getByRole('list', { name: 'Productos' })).toContainText('Arroz extra 1 kg', { timeout: 10_000 });
  await client.screenshot({ path: `.cache/capturas/${info.project.name}/1f-compra-en-vivo.png`, fullPage: true, animations: 'disabled' });
  await axeScreen(client, 'Compra en vivo', found);

  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Confirmar venta' }).click();
  await expect(page.getByRole('dialog', { name: /Boleta B001-/ })).toBeVisible();

  await expect(client.getByRole('status').filter({ hasText: 'Venta confirmada' })).toBeVisible({ timeout: 10_000 });
  await expect(client.getByText(/Disponible hasta el \d\d\/\d\d\/\d{4}/)).toBeVisible();
  const boleta = await client.getByRole('link', { name: 'Ver mi boleta' }).getAttribute('href');
  expect(boleta).toMatch(/#boleta=[A-Za-z0-9_-]+$/);
  await client.screenshot({ path: `.cache/capturas/${info.project.name}/1g-compra-confirmada.png`, fullPage: true, animations: 'disabled' });
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
