// Bloque 212: Almacén › Inventario (en Cuentas hasta el bloque 160), Finanzas › Reportes y Para el contador. Con muchas vistas, en el celular se elige
// de una lista (en la PC, botones con aria-pressed); el mes del contador en español; «Flujo de caja» (Pronto) ya no
// está en el menú. Axe sin hallazgos; capturas 4-finanzas-*.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('Inventario, Reportes y Para el contador', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const shot = (n: string) => page.screenshot({ path: `.cache/capturas/${info.project.name}/4-finanzas-${n}.png`, fullPage: true, animations: 'disabled' });
  const found: AxeFindings = {};
  const mobile = info.project.name.startsWith('celular');
  await enterAsOwner(page);

  await goTo(page, 'Almacén', 'Inventario');
  await expect(page.getByRole('heading', { name: 'Inventario', level: 1 })).toBeVisible();
  if (mobile) {
    await page.getByRole('combobox', { name: 'Tarea' }).selectOption({ label: 'Mermas' });
  } else {
    await page.getByRole('group', { name: 'Tarea' }).getByRole('button', { name: 'Mermas' }).click();
    await expect(page.getByRole('group', { name: 'Tarea' }).getByRole('button', { name: 'Mermas' })).toHaveAttribute('aria-pressed', 'true');
  }
  await axeScreen(page, 'Inventario', found);
  await shot('inventario');

  await goTo(page, 'Finanzas', 'Reportes');
  await expect(page.getByRole('heading', { name: 'Reportes', level: 1 })).toBeVisible();
  if (mobile) await page.getByRole('combobox', { name: 'Ver ventas' }).selectOption({ label: 'Por hora' });
  else await page.getByRole('group', { name: 'Ver ventas' }).getByRole('button', { name: 'Por hora' }).click();
  await axeScreen(page, 'Reportes', found);
  await shot('reportes');

  await goTo(page, 'Finanzas', 'Para el contador');
  await expect(page.getByRole('heading', { name: 'Para el contador', level: 1 })).toBeVisible();
  const month = page.getByLabel('Mes');
  await expect(month.locator('option:checked')).toHaveText(/^(enero|febrero|marzo|abril|mayo|junio|julio|agosto|setiembre|octubre|noviembre|diciembre) \d{4}$/);
  await axeScreen(page, 'Para el contador', found);
  await shot('contador');

  // «Flujo de caja» no aparece hasta que exista.
  await expect(page.getByRole('button', { name: 'Flujo de caja' })).toHaveCount(0);

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
