// Finanzas › Análisis (bloque 261): después de una venta se ven las cifras clave del negocio, sin errores de
// accesibilidad, en PC y celular.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('análisis: ventas, ticket, ganancia, horas pico y medios de pago', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(1)); // Arroz extra 1 kg
  await scan.press('Enter');
  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Confirmar venta' }).click();
  await page.getByRole('button', { name: 'Listo' }).click();

  await goTo(page, 'Finanzas', 'Análisis');
  const main = page.locator('main');
  for (const t of ['Ticket promedio', 'Ganancia bruta', 'Plata parada en productos', 'Ventas por día', 'Horas pico', 'Cómo te pagan', 'Productos parados'])
    await expect(main.getByText(t, { exact: true }).first()).toBeVisible();
  await expect(main.getByText('S/ 4.80').first()).toBeVisible();
  await expect(main.getByRole('img', { name: /Ventas por día/ })).toBeVisible();
  // Lo que se vendió hoy no sale como «parado».
  await expect(main.getByText('Arroz extra 1 kg')).toHaveCount(0);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/9a-analisis.png`, fullPage: true, animations: 'disabled' });
  const found: AxeFindings = {};
  await axeScreen(page, 'Finanzas › Análisis', found);
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
