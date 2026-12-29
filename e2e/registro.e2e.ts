// Bloque 208: Vitrina › Plantilla, Cargar mi tienda, Registros, Catálogo base y Registrar rediseñadas. Se marca un
// grupo de la plantilla (la casilla está al lado del «summary», no dentro), se crean inactivos desde la barra fija,
// Registros los muestra filtrando «Por dónde = plantilla de bodega», y cada pantalla pasa axe sin hallazgos.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('plantilla → registros, y las pantallas de alta sin hallazgos de axe', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const shot = (n: string) => page.screenshot({ path: `.cache/capturas/${info.project.name}/2-registro-${n}.png`, fullPage: true, animations: 'disabled' });
  const found: AxeFindings = {};
  await enterAsOwner(page);

  // Plantilla: marcar el primer grupo con su casilla (fuera del summary) y crear desde la barra.
  await goTo(page, 'Vitrina', 'Plantilla');
  await expect(page.getByRole('heading', { name: 'Plantilla de productos', level: 1 })).toBeVisible();
  const group = page.locator('.pantry-group').first();
  const check = group.locator('.pantry-group-head input[type=checkbox]');
  await expect(group.locator('summary input')).toHaveCount(0);
  await check.check();
  const bar = page.getByRole('region', { name: 'Productos marcados' });
  await expect(bar).toBeVisible();
  await axeScreen(page, 'Plantilla', found);
  await shot('plantilla');
  await bar.getByRole('button', { name: /^Crear \d+ inactivos?$/ }).click();
  await expect(page.getByRole('status').filter({ hasText: /creados? inactivos?/ })).toBeVisible();
  await expect(bar).toHaveCount(0);

  // Cargar mi tienda: avance arriba y el siguiente paso destacado.
  await goTo(page, 'Vitrina', 'Cargar mi tienda');
  await expect(page.getByRole('heading', { name: 'Cargar mi tienda', level: 1 })).toBeVisible();
  await expect(page.getByRole('meter', { name: 'Avance del catálogo' })).toBeVisible();
  await expect(page.locator('.setup-step[aria-current="step"]')).toHaveCount(1);
  await axeScreen(page, 'Cargar mi tienda', found);
  await shot('cargar');

  // Registros: los recién creados salen con «plantilla de bodega».
  await goTo(page, 'Vitrina', 'Registros');
  await expect(page.getByRole('heading', { name: 'Registros de productos', level: 1 })).toBeVisible();
  await page.getByLabel('Por dónde').selectOption('plantilla');
  await expect(page.locator('.registry-table tbody tr').first()).toContainText('Registró (plantilla de bodega)');
  await axeScreen(page, 'Registros', found);
  await shot('registros');
  await page.getByLabel('Desde').fill('2000-01-01');
  await page.getByLabel('Hasta').fill('2000-01-02');
  await expect(page.getByText('Ningún registro con esos filtros')).toBeVisible();
  await page.getByRole('button', { name: 'Quitar filtros' }).click();
  await expect(page.locator('.registry-table')).toBeVisible();

  // Catálogo base sin nube: estado vacío que explica qué es.
  await goTo(page, 'Vitrina', 'Catálogo base');
  await expect(page.getByText('El catálogo base vive en la nube')).toBeVisible();
  await axeScreen(page, 'Catálogo base', found);
  await shot('catalogo');

  // Registrar: en la PC la cámara espera a que la pidan; en el celular se abre sola.
  await goTo(page, 'Vitrina', 'Registrar');
  await expect(page.getByRole('heading', { name: 'Registrar productos', level: 1 })).toBeVisible();
  const mobile = info.project.name.startsWith('celular');
  await expect(page.getByRole('button', { name: mobile ? 'Cerrar cámara' : 'Abrir cámara' })).toBeVisible();
  await axeScreen(page, 'Registrar', found);
  await shot('registrar');

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
