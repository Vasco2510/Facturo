// Venta de punta a punta en un navegador real (bloque 197): escanear → cobrar → la venta aparece en el historial.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('escanear dos productos, cobrar en efectivo y ver la venta en el historial', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'el flujo no depende del color: basta con los proyectos claros');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Caja');

  const scan = page.getByLabel('Código de barras');
  await scan.fill(`2*${internalEAN13(1)}`); // 2 × Arroz extra 1 kg (S/ 4.80)
  await scan.press('Enter');
  await scan.fill(internalEAN13(7)); // Agua mineral 625 ml (S/ 1.50)
  await scan.press('Enter');

  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: /Cobrar S\/\s?11\.10/ })).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar venta' }).click();
  await expect(page.getByText(/Venta #1 registrada/)).toBeVisible();

  await goTo(page, 'Cuentas', 'Historial');
  await expect(page.locator('main')).toContainText('11.10');
  expect(errors).toEqual([]);
});
