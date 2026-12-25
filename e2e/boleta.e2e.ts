// Boleta al confirmar la venta (bloque 249): sale sola, dice PRUEBA, se cierra con «Listo» o con el siguiente código
// del lector, y el enlace del QR del cliente abre la boleta sin ingresar a la app y la descarga en JPG.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('cobrar → boleta con QR → enlace del cliente → imagen JPG', async ({ page, context }, info) => {
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(7)); // Agua mineral 625 ml (S/ 1.50)
  await scan.press('Enter');
  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Confirmar venta' }).click();

  const boleta = page.getByRole('dialog', { name: /Boleta B001-0000000\d/ });
  await expect(boleta).toBeVisible();
  await expect(boleta).toContainText('BOLETA DE VENTA ELECTRÓNICA');
  await expect(boleta).toContainText('PRUEBA · SIN VALOR LEGAL');
  await expect(boleta.getByRole('img', { name: 'QR SUNAT' })).toBeVisible();
  // Ocupa la pantalla entera (100 dvh) sin scroll de la página.
  const box = await boleta.boundingBox();
  expect(Math.round(box!.height)).toBe(page.viewportSize()!.height);
  if (!info.project.name.startsWith('pc')) await boleta.getByRole('button', { name: 'QR para el cliente' }).click();
  await expect(boleta.getByRole('img', { name: 'QR para llevarse la boleta' })).toBeVisible();
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/1c-caja-boleta.png`, animations: 'disabled' });
  // Pantalla nueva: axe sin ningún hallazgo (no entra a la línea base).
  const found: AxeFindings = {};
  await axeScreen(page, 'Boleta', found);
  const link = await boleta.getByRole('link', { name: 'Abrir el enlace' }).getAttribute('href');
  expect(link).toMatch(/\/#boleta=[A-Za-z0-9_-]+$/);

  // El siguiente código del lector cierra la boleta y entra a la caja.
  await page.keyboard.type(internalEAN13(7));
  await page.keyboard.press('Enter');
  await expect(boleta).toBeHidden();
  await expect(page.getByLabel(/Cantidad de Agua mineral/).first()).toHaveValue('1');

  // El cliente abre el enlace en otra pestaña: ve la boleta sin ingresar y la descarga.
  const client = await context.newPage();
  await client.goto(link!);
  await expect(client.getByRole('heading', { name: /Boleta B001-/ })).toBeVisible();
  await expect(client.locator('main')).toContainText('PRUEBA · SIN VALOR LEGAL');
  await expect(client.locator('main')).not.toContainText('¿Quién entra?');
  const download = client.waitForEvent('download');
  await client.getByRole('button', { name: 'Guardar imagen (JPG)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^boleta-B001-\d{8}\.jpg$/);
  await file.saveAs(`.cache/capturas/${info.project.name}/1e-boleta.jpg`);
  await client.screenshot({ path: `.cache/capturas/${info.project.name}/1d-boleta-cliente.png`, fullPage: true, animations: 'disabled' });
  await axeScreen(client, 'Boleta del cliente', found);
  expect(found).toEqual({});
  await client.goto(link!.replace(/#boleta=.*/, '#boleta=roto'));
  await expect(client.getByRole('heading', { name: 'No se pudo abrir la boleta' })).toBeVisible();
  expect(errors).toEqual([]);
});
