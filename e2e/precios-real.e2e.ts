// Prueba real del bloque 232: consulta las tiendas de verdad (internet), así que no corre con `npm run e2e`.
// Para correrla: FACTURO_PRECIOS_REAL=1 npx playwright test e2e/precios-real.e2e.ts --project=celular-claro
import { expect, test } from '@playwright/test';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

// Un código real que Plaza Vea vende (visto por el recolector, bloque 227).
const REAL_EAN = '7750060004359';

test('un código no registrado muestra su precio en otras tiendas', async ({ page }, info) => {
  test.skip(!process.env.FACTURO_PRECIOS_REAL, 'usa internet: solo con FACTURO_PRECIOS_REAL=1');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(REAL_EAN);
  await scan.press('Enter');
  const panel = page.getByRole('region', { name: 'Precio en otras tiendas' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('listitem').first()).toContainText(/S\/\s?\d+\.\d{2}/, { timeout: 8_000 });
  await panel.screenshot({ path: `.cache/capturas/${info.project.name}/precios-en-vivo.png` });
  // Bloque 236: «Completar ficha» llena el alta rápida con nombre, presentación y el precio promedio.
  await panel.getByRole('button', { name: 'Completar ficha' }).click();
  const ficha = page.locator('#quick-register');
  await expect(ficha).toContainText('Ficha completada con lo encontrado');
  await expect(ficha.getByLabel('Nombre')).not.toHaveValue('');
  await expect(ficha.getByLabel('Presentación')).toHaveValue(/\d/);
  await expect(ficha.getByLabel('Precio (S/)')).toHaveValue(/^\d+\.\d{2}$/);
  await ficha.screenshot({ path: `.cache/capturas/${info.project.name}/ficha-completada.png` });
  expect(errors).toEqual([]);
});
