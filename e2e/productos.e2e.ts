// Bloque 207: Vitrina › Productos rediseñada. La lista va primero; «Nuevo producto» abre el formulario, se crea un
// producto, se edita desde su tarjeta («Ficha») y las acciones secundarias quedan en «Más». Axe sin hallazgos.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('crear y editar un producto desde Vitrina › Productos', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  const shot = (n: string) => page.screenshot({ path: `.cache/capturas/${info.project.name}/2a-productos-${n}.png`, fullPage: true, animations: 'disabled' });
  await enterAsOwner(page);
  await goTo(page, 'Vitrina', 'Productos');
  await expect(page.getByRole('heading', { name: 'Productos', level: 1 })).toBeVisible();
  const form = page.getByRole('form', { name: 'Nuevo producto' });
  await expect(form).toHaveCount(0);
  // La lista se ve sin bajar: la primera tarjeta está dentro de la primera pantalla.
  const firstCard = page.locator('.product-card').first();
  await expect(firstCard).toBeInViewport();
  const found: AxeFindings = {};
  await axeScreen(page, 'Productos', found);
  await shot('lista');

  // Crear.
  const nuevo = page.getByRole('button', { name: 'Nuevo producto' });
  await nuevo.click();
  await expect(nuevo).toHaveAttribute('aria-expanded', 'true');
  await expect(form).toBeVisible();
  await form.getByLabel('Código de barras (escanéalo aquí)').fill(internalEAN13(907));
  await form.getByLabel('Nombre').fill('Gaseosa limón 500 ml');
  await form.getByLabel('Precio con IGV').fill('2.50');
  await form.getByLabel('Stock inicial').fill('12');
  await axeScreen(page, 'Nuevo producto', found);
  await shot('nuevo');
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Creado: Gaseosa limón 500 ml' })).toBeVisible();
  // Queda abierto y vacío para el siguiente.
  await expect(form.getByLabel('Nombre')).toHaveValue('');
  await form.getByRole('button', { name: 'Cerrar' }).click();
  await expect(form).toHaveCount(0);

  // Editar desde la tarjeta.
  await page.getByLabel('Buscar por nombre o código').fill('gaseosa');
  const card = page.locator('.product-card', { hasText: 'Gaseosa limón 500 ml' });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('S/ 2.50');
  await card.getByRole('button', { name: 'Ficha' }).click();
  const edit = page.getByRole('form', { name: 'Editar producto' });
  await expect(edit).toBeVisible();
  await expect(edit.getByLabel('Nombre')).toHaveValue('Gaseosa limón 500 ml');
  await edit.getByLabel('Precio con IGV').fill('2.80');
  await edit.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Actualizado: Gaseosa limón 500 ml' })).toBeVisible();
  await expect(edit).toHaveCount(0);
  await expect(card).toContainText('S/ 2.80');

  // Las acciones secundarias están en «Más».
  await expect(card.getByRole('button', { name: 'Ajuste' })).toBeHidden();
  await card.getByRole('button', { name: 'Más' }).click();
  await expect(card.getByRole('button', { name: 'Ajuste' })).toBeVisible();
  await expect(card.getByRole('button', { name: /^Historial/ })).toBeVisible();
  await axeScreen(page, 'Tarjeta con Más', found);
  await shot('tarjeta');
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
