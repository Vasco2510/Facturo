// Bloque 271: en Vitrina › Registrar, salir con un producto a medio llenar lo deja como borrador; «Seguir» lo retoma
// con lo escrito y «Guardar producto» (al lado del precio de venta) lo guarda y quita el borrador. Axe sin hallazgos.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('Registrar: salir sin guardar deja un borrador que se retoma', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  await enterAsOwner(page);
  await goTo(page, 'Vitrina', 'Registrar');
  await page.getByRole('button', { name: 'Sin código' }).click();
  await page.getByRole('button', { name: 'Escribir a mano' }).click();
  await page.getByRole('textbox', { name: /^Nombre/ }).fill('Turrón de prueba');
  await page.getByRole('textbox', { name: /^Precio de venta/ }).fill('4.50');
  // El botón chico de guardar está en la misma fila que el precio de venta.
  const price = await page.getByRole('textbox', { name: /^Precio de venta/ }).boundingBox();
  const save = await page.getByRole('button', { name: 'Guardar producto' }).boundingBox();
  expect(Math.abs(price!.y + price!.height - (save!.y + save!.height))).toBeLessThan(8);

  // Se va a otra pantalla sin guardar y vuelve: el producto quedó en Borradores.
  await goTo(page, 'Vitrina', 'Productos');
  await goTo(page, 'Vitrina', 'Registrar');
  const drafts = page.getByRole('region', { name: 'Borradores' });
  await expect(drafts).toContainText('Turrón de prueba');
  await expect(drafts).toContainText('precio S/ 4.50');
  await axeScreen(page, 'Registrar con borradores', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/2r-registrar-borradores.png`, fullPage: true, animations: 'disabled' });

  await drafts.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.getByRole('textbox', { name: /^Nombre/ })).toHaveValue('Turrón de prueba');
  await expect(page.getByRole('textbox', { name: /^Precio de venta/ })).toHaveValue('4.50');
  await page.getByRole('button', { name: 'Guardar producto' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Guardado: Turrón de prueba' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Borradores' })).toHaveCount(0);

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
