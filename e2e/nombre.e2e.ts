// Bloque 264: en Vitrina › Registrar el nombre sugiere fichas mientras se escribe (aquí, de la plantilla de bodega:
// el backend local no tiene catálogo base) y elegir una llena marca, contenido y categoría.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('Registrar: el nombre sugiere a media palabra y llena la ficha', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Vitrina', 'Registrar');
  await page.getByRole('button', { name: 'Sin código' }).click();
  await page.getByRole('button', { name: 'Escribir a mano' }).click();
  const name = page.getByRole('textbox', { name: /^Nombre/ });
  await name.fill('inca 3 l');
  const list = page.getByRole('list', { name: 'Fichas sugeridas' });
  await expect(list.getByRole('button', { name: /Gaseosa · Inca Kola · 3 L/ })).toBeVisible();
  const found: AxeFindings = {};
  await axeScreen(page, 'Registrar con sugerencias', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/2r-registrar-sugerencias.png`, fullPage: true, animations: 'disabled' });
  await list.getByRole('button', { name: /Gaseosa · Inca Kola · 3 L/ }).click();
  await expect(list).toHaveCount(0);
  await expect(name).toHaveValue('Gaseosa');
  await expect(page.getByRole('textbox', { name: /^Marca/ })).toHaveValue('Inca Kola');
  await expect(page.getByRole('textbox', { name: /^Contenido/ })).toHaveValue('3 L');
  // Lo que no calza con nada no muestra la lista.
  await name.fill('zzzz qqq');
  await expect(page.getByRole('list', { name: 'Fichas sugeridas' })).toHaveCount(0);
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
