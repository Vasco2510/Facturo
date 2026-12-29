// PIN de 6 dígitos (bloque 246): solo números, «Ver PIN» a voluntad y «¿Olvidaste tu PIN?».
import { expect, test } from '@playwright/test';
import { collectPageErrors, fromMenu, PIN } from './helpers';

test('PIN de 6 dígitos, «Ver PIN» y «¿Olvidaste tu PIN?»', async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Dueño/ }).click();

  // Crear: dice que son 6 dígitos numéricos, no deja letras y rechaza 4 dígitos.
  await expect(page.getByText('6 dígitos numéricos', { exact: false }).first()).toBeVisible();
  const nuevo = page.getByLabel('PIN nuevo');
  await nuevo.fill('12ab34');
  await expect(nuevo).toHaveValue('1234');
  await page.getByLabel('Repite el PIN').fill('1234');
  await page.getByRole('button', { name: 'Guardar PIN' }).click();
  await expect(page.getByText('El PIN debe tener 6 dígitos (solo números)')).toBeVisible();

  // «Ver PIN» empieza apagado y solo lo prende quien escribe.
  const ver = page.getByLabel('Ver PIN');
  await expect(ver).not.toBeChecked();
  await expect(nuevo).toHaveAttribute('type', 'password');
  await ver.check();
  await expect(nuevo).toHaveAttribute('type', 'text');
  await nuevo.fill(PIN);
  await page.getByLabel('Repite el PIN').fill(PIN);
  await page.getByRole('button', { name: 'Guardar PIN' }).click();
  await expect(page.getByRole('button', { name: 'Menú' })).toBeVisible();

  // Volver a entrar: PIN oculto, con su ayuda; el enlace de olvido explica qué hacer si nadie más puede autorizar.
  await fromMenu(page, 'Cambiar de usuario');
  await page.getByRole('button', { name: /Dueño/ }).click();
  await expect(page.getByLabel('PIN', { exact: true })).toHaveAttribute('type', 'password');
  await expect(page.getByLabel('Ver PIN')).not.toBeChecked();
  await page.getByRole('button', { name: '¿Olvidaste tu PIN?' }).click();
  await expect(page.getByText('nadie más puede autorizar un PIN nuevo')).toBeVisible();
  await page.getByRole('button', { name: 'Volver' }).click();
  await page.getByLabel('PIN', { exact: true }).fill(PIN);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: 'Menú' })).toBeVisible();
  expect(errors).toEqual([]);
});
