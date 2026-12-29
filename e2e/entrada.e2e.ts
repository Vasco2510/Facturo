// Bloque 210: entrada (¿Quién entra? → crear PIN → Inicio), salir y volver con el PIN, y cambio de módulo. En el
// celular la pestaña activa de un módulo con muchas pantallas queda a la vista (hallazgo T5). Axe sin hallazgos.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, fromMenu, goTo, PIN } from './helpers';

test('entrar, bloquear, volver con el PIN y cambiar de módulo', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = collectPageErrors(page);
  const shot = (n: string) => page.screenshot({ path: `.cache/capturas/${info.project.name}/0-entrada-${n}.png`, fullPage: true, animations: 'disabled' });
  const found: AxeFindings = {};

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /¿Quién entra\?/ })).toBeVisible();
  await axeScreen(page, '¿Quién entra?', found);
  await shot('quien');
  await page.getByRole('button', { name: /Dueño/ }).click();
  await expect(page.getByLabel('PIN nuevo')).toBeFocused();
  await axeScreen(page, 'Crear PIN', found);
  await shot('crear-pin');
  await page.getByLabel('PIN nuevo').fill(PIN);
  await page.getByLabel('Repite el PIN').fill(PIN);
  await page.getByRole('button', { name: 'Guardar PIN' }).click();
  await expect(page.getByRole('button', { name: 'Menú' })).toBeVisible();

  // La cabecera no repite «Dueño – Dueño».
  await expect(page.locator('header').first()).not.toContainText(/Dueño\s*[–-]\s*Dueño/);
  await axeScreen(page, 'Inicio', found);
  await shot('inicio');

  // Salir y volver: ahora pide el PIN que se creó.
  await fromMenu(page, 'Cambiar de usuario');
  await page.getByRole('button', { name: /Dueño/ }).click();
  const pin = page.getByLabel('PIN', { exact: true });
  await expect(pin).toBeFocused();
  await axeScreen(page, 'PIN', found);
  await shot('pin');
  await pin.fill('000000');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toContainText(/PIN/);
  await pin.fill(PIN);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: 'Menú' })).toBeVisible();

  // Cambio de módulo: Vitrina › Registros (de las últimas pantallas) y luego Cuentas.
  await goTo(page, 'Vitrina', 'Registros');
  await expect(page.getByRole('heading', { name: 'Registros de productos', level: 1 })).toBeVisible();
  const active = page.getByRole('navigation', { name: 'Pantallas de Vitrina' }).getByRole('button', { name: 'Registros', exact: true });
  await expect(active).toHaveAttribute('aria-current', 'page');
  await expect(active).toBeInViewport();
  await shot('vitrina-registros');
  await goTo(page, 'Cuentas');
  await expect(page.getByRole('navigation', { name: 'Pantallas de Cuentas' })).toBeVisible();
  await axeScreen(page, 'Cuentas', found);
  await shot('cuentas');

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
