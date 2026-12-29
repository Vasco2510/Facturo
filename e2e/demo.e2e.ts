// Bloque 218: la demo (`npm run demo`, servidor de Vite en modo «demo» en el puerto 5181) abre una bodega ficticia
// con 2 meses de historia, avisa que es demo y se entra con el PIN 123456. Sus capturas van al portafolio.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, goTo } from './helpers';

const DEMO = 'http://localhost:5181';

test('demo: bodega ficticia con historia, aviso y PIN del demo', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  const shot = (n: string) => page.screenshot({ path: `.cache/capturas/${info.project.name}/9-demo-${n}.png`, fullPage: true, animations: 'disabled' });
  await page.goto(DEMO);
  const banner = page.getByRole('note').filter({ hasText: 'Demo' });
  await expect(banner).toContainText('123456', { timeout: 60_000 });
  await page.getByRole('button', { name: /Dueño/ }).click();
  await page.getByLabel('PIN', { exact: true }).fill('123456');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: 'Menú' })).toBeVisible();
  await shot('inicio');
  await axeScreen(page, 'Demo › Inicio', found);

  // El análisis tiene 30 días de ventas con ganancia.
  await goTo(page, 'Finanzas', 'Análisis');
  await expect(page.getByText(/Ganancia/).first()).toBeVisible();
  await expect(page.getByText('Todavía no hay ventas')).toHaveCount(0);
  await shot('analisis');
  await goTo(page, 'Cuentas', 'Movimiento del día');
  await shot('movimiento');
  await goTo(page, 'Cuentas', 'Clientes y fiado');
  await expect(page.getByText(/Carmen Ramos/).first()).toBeVisible();
  await goTo(page, 'Vitrina', 'Productos');
  await expect(page.getByText('Pan francés (bolsa x10)').first()).toBeVisible();
  await shot('productos');
  await goTo(page, 'Caja');
  await shot('caja');

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
