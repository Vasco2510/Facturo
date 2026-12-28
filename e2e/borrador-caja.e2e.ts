// Bloque 272: en la Caja, un código que no existe se empieza a registrar, se cancela sin guardar y al volver a
// escanearlo se recupera lo escrito. Guardar es un ícono a la altura del precio. Axe sin hallazgos.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

const CODE = '7751234567895';

test('Caja: el borrador del código nuevo se recupera al volver a escanearlo', async ({ page }) => {
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(CODE);
  await scan.press('Enter');
  await page.getByRole('button', { name: /^Registrarlo ahora/ }).click();
  const form = page.locator('#quick-register');
  await form.getByLabel('Nombre').fill('Jabón Dove original');
  await form.getByLabel('Presentación').fill('Caja 90g');
  const price = await form.getByLabel('Precio (S/)').boundingBox();
  const save = await form.getByRole('button', { name: 'Guardar y agregar' }).boundingBox();
  expect(Math.abs(price!.y + price!.height - (save!.y + save!.height))).toBeLessThan(8);
  await axeScreen(page, 'Alta rápida en la Caja', found);
  await page.waitForTimeout(600); // la pausa del borrador
  await form.getByRole('button', { name: 'Cancelar' }).click();
  await expect(form).toHaveCount(0);

  // Otra vez el mismo código: el enlace avisa del borrador y la ficha vuelve llena.
  await scan.fill(CODE);
  await scan.press('Enter');
  await page.getByRole('button', { name: /Seguir registrándolo/ }).click();
  await expect(form.getByText(/Se recuperó lo que dejaste/)).toBeVisible();
  await expect(form.getByLabel('Nombre')).toHaveValue('Jabón Dove original');
  await expect(form.getByLabel('Presentación')).toHaveValue('Caja 90g');
  await form.getByLabel('Precio (S/)').fill('3.20');
  await form.getByRole('button', { name: 'Guardar y agregar' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText(/Jabón Dove original.*registrado y agregado/)).toBeVisible();
  // Ya guardado, el borrador se fue.
  expect(await page.evaluate(() => localStorage.getItem('pos-app/register-drafts'))).toBeNull();

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
