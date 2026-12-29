// Bloque 211: Cuentas › Movimiento del día, Comprobantes, Por pagar y Clientes y fiado rediseñadas: título con su
// acción (PageHeader), cifras con StatCard y vacíos que dicen qué hacer. Axe sin hallazgos; capturas 3-cuentas-*.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('Cuentas: títulos, cifras y vacíos con qué hacer', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const shot = (n: string) => page.screenshot({ path: `.cache/capturas/${info.project.name}/3-cuentas-${n}.png`, fullPage: true, animations: 'disabled' });
  const found: AxeFindings = {};
  await enterAsOwner(page);

  await goTo(page, 'Cuentas', 'Movimiento del día');
  await expect(page.getByRole('heading', { name: 'Movimiento del día', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Día')).toBeVisible();
  await expect(page.locator('[data-slot="stat-card"]')).toHaveCount(6);
  await axeScreen(page, 'Movimiento del día', found);
  await shot('movimiento');

  await goTo(page, 'Cuentas', 'Comprobantes');
  await expect(page.getByRole('heading', { name: 'Comprobantes de compra', level: 1 })).toBeVisible();
  await expect(page.getByText('Todavía no hay comprobantes registrados')).toBeVisible();
  await axeScreen(page, 'Comprobantes', found);
  await shot('comprobantes');
  await page.getByRole('button', { name: 'Registrar el primero' }).click();
  await expect(page.getByRole('heading', { name: 'Nuevo comprobante' })).toBeVisible();

  await goTo(page, 'Cuentas', 'Por pagar');
  await expect(page.getByRole('heading', { name: 'Cuentas por pagar', level: 1 })).toBeVisible();
  await expect(page.locator('[data-slot="stat-card"]')).toHaveCount(3);
  await axeScreen(page, 'Por pagar', found);
  await shot('por-pagar');

  await goTo(page, 'Cuentas', 'Clientes y fiado');
  await expect(page.getByRole('heading', { name: 'Clientes y fiado', level: 1 })).toBeVisible();
  await expect(page.getByText('Todavía no hay clientes')).toBeVisible();
  await page.getByRole('button', { name: 'Fiado', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Fiado', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Nadie fía todavía')).toBeVisible();
  await axeScreen(page, 'Clientes y fiado', found);
  await shot('fiado');

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
