// Bloque 164: Almacén › Pedido de la semana. El arroz (mínimo 10) se cuenta en 4: el pedido lo trae para llegar al
// mínimo; se corrige a mano, un presupuesto inválido avisa, y «Por reponer» ya no tiene «Pedido por ventas».
// Axe sin hallazgos; captura 3-almacen-pedido-semana.
import { expect, test, type Page } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

async function task(page: Page, mobile: boolean, label: string) {
  if (mobile) await page.getByRole('combobox', { name: 'Tarea' }).selectOption({ label });
  else await page.getByRole('group', { name: 'Tarea' }).getByRole('button', { name: label }).click();
}

test('Pedido de la semana: llega al mínimo, se edita y valida el presupuesto', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  const mobile = info.project.name.startsWith('celular');
  await enterAsOwner(page);

  await goTo(page, 'Almacén', 'Inventario');
  await task(page, mobile, 'Conteo / ajuste');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(1)); // Arroz extra 1 kg: stock 40, mínimo 10
  await scan.press('Enter');
  await page.getByLabel('Unidades contadas').fill('4');
  await page.getByLabel('Motivo').selectOption('Conteo físico');
  await page.getByRole('button', { name: 'Guardar ajuste' }).click();
  await expect(page.getByText(/^Ajuste guardado/)).toBeVisible();

  await goTo(page, 'Almacén', 'Pedido de la semana');
  await expect(page.getByRole('heading', { name: 'Pedido de la semana', level: 1 })).toBeVisible();
  const qty = page.getByLabel('Pedir de Arroz extra 1 kg');
  await expect(qty).toHaveValue('6');
  await expect(page.getByText(/llega al mínimo/)).toBeVisible();
  await axeScreen(page, 'Pedido de la semana', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/3-almacen-pedido-semana.png`, fullPage: true, animations: 'disabled' });

  await qty.fill('12');
  await qty.blur();
  await expect(page.getByText(/cambiado a mano/)).toBeVisible();
  await page.getByRole('button', { name: 'Deshacer cambios' }).click();
  await expect(page.getByLabel('Pedir de Arroz extra 1 kg')).toHaveValue('6');

  await page.getByLabel('Presupuesto (opcional)').fill('abc');
  await expect(page.getByRole('alert')).toContainText('El presupuesto debe ser un monto');

  await goTo(page, 'Almacén', 'Inventario');
  await task(page, mobile, 'Por reponer');
  await expect(page.getByText(/usa Almacén › Pedido de la semana/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pedido por ventas' })).toHaveCount(0);

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
