// Bloque 161: Almacén › Inventario › Vencimientos por lote. Se recibe leche con un lote ya vencido y otro que vence en
// 10 días; la pantalla los agrupa (vencidos / 15 días) con el valor en riesgo, y «Retirar vencido» lo saca como merma.
// Axe sin hallazgos; captura 3-almacen-vencimientos.
import { expect, test, type Page } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

// El navegador corre con hora de Lima (playwright.config) y la CI en UTC: el día se calcula en Lima (UTC−5).
const shift = (days: number) => new Date(Date.now() - 5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);

async function task(page: Page, mobile: boolean, label: string) {
  if (mobile) await page.getByRole('combobox', { name: 'Tarea' }).selectOption({ label });
  else await page.getByRole('group', { name: 'Tarea' }).getByRole('button', { name: label }).click();
}

async function receive(page: Page, qty: number, expiresOn: string) {
  const scan = page.getByLabel('Código de barras');
  await scan.fill(`${qty}*${internalEAN13(4)}`); // Leche evaporada 400 g
  await scan.press('Enter');
  await page.getByLabel(/^Vencimiento de Leche evaporada/).fill(expiresOn);
  await page.getByRole('button', { name: /^Registrar ingreso/ }).click();
  await expect(page.getByText(/^Ingreso registrado/)).toBeVisible();
}

test('Vencimientos por lote: agrupa, valora y retira lo vencido', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  const mobile = info.project.name.startsWith('celular');
  // La recepción pide confirmar con confirm() nativo: aquí se acepta (el helper los descarta).
  page.removeAllListeners('dialog');
  page.on('dialog', (d) => void d.accept());
  await enterAsOwner(page);

  await goTo(page, 'Almacén', 'Inventario');
  await task(page, mobile, 'Recepción');
  await receive(page, 3, shift(-2));
  await receive(page, 5, shift(10));

  await task(page, mobile, 'Vencimientos');
  const expired = page.getByRole('region', { name: 'Vencidos' });
  await expect(expired.getByRole('row', { name: /Leche evaporada/ })).toContainText('venció hace 2 días');
  await expect(page.getByRole('region', { name: 'Vence en 15 días' }).getByRole('row', { name: /Leche evaporada/ })).toContainText('vence en 10 días');
  await expect(page.getByText(/^Valor en riesgo \(a costo\)/)).toContainText('1 vencidos');
  await axeScreen(page, 'Vencimientos', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/3-almacen-vencimientos.png`, fullPage: true, animations: 'disabled' });

  await expired.getByRole('button', { name: 'Retirar vencido' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Retirar vencido' }).click();
  await expect(page.getByRole('status')).toContainText('Retirado: Leche evaporada 400 g −3 por vencido');
  await expect(page.getByRole('region', { name: 'Vencidos' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Vence en 15 días' })).toBeVisible();

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
