// Bloques 241–244: Vitrina › Precios y ofertas. Factura pegada → costo por unidad → guardar el costo → precio sugerido
// con su justificación → plan de ofertas → crear la promoción. Backend local (sin IA: la foto necesita la nube).
import { expect, test } from '@playwright/test';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

const FACTURA = ['FACTURA F001-000321', 'RUC 20512345678', '2 AGUA MINERAL 625 ML X15 12.71 25.42', 'OP. GRAVADA 25.42', 'IGV 4.58', 'IMPORTE TOTAL 30.00'].join('\n');

test('de la factura al costo unitario, al precio sugerido y a una oferta', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Vitrina', 'Precios y ofertas');
  await expect(page.getByRole('heading', { name: 'Precios y ofertas' })).toBeVisible();

  // 1) Costos de factura: 25.42 sin IGV × 1.18 = 30.00 ÷ (2 × 15) = S/ 1.0000 por botella.
  await page.getByLabel('O pega el texto de la factura').fill(FACTURA);
  await page.getByRole('button', { name: 'Calcular desde el texto' }).click();
  const line = page.locator('.cost-line').first();
  await expect(line).toContainText('2 × 15 = 30 und');
  await expect(line).toContainText('S/ 1.0000 c/u');
  await expect(line.getByLabel('Producto')).toHaveValue('p7');
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/vitrina-precios-costos.png`, fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Guardar 1 costo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'costo actualizado en 1 producto' })).toBeVisible();

  // 2) Precio sugerido: el agua ya tiene costo; su justificación tiene al menos 3 líneas.
  await page.getByRole('tab', { name: 'Precio sugerido' }).click();
  await page.getByRole('radio', { name: 'Todos' }).click();
  const advice = page.locator('.advice').filter({ hasText: 'Agua mineral 625 ml' });
  await expect(advice).toBeVisible();
  await expect(advice.locator('ol.why > li')).toHaveCount(5); // costo, mercado, rotación, rol (bloque 247) y resultado
  await expect(advice).toContainText('Rol: ');
  await expect(advice).toContainText('Costo unitario S/ 1.00');
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/vitrina-precios-sugerido.png`, fullPage: true, animations: 'disabled' });

  // 3) Plan de ofertas: 100 botellas sin ventas → candidato con propuestas; crear «2 por S/ X».
  await page.getByRole('tab', { name: 'Plan de ofertas' }).click();
  const cand = page.locator('.offer-candidate').filter({ hasText: 'Agua mineral 625 ml' });
  await expect(cand).toContainText('sin ventas en 30 días');
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/vitrina-precios-ofertas.png`, fullPage: true, animations: 'disabled' });
  const nforx = cand.locator('.proposal.kind-nforx');
  await expect(nforx).toContainText('2 por');
  await nforx.getByRole('button', { name: 'Crear promoción' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'promoción' })).toBeVisible();
  // Con la promoción vigente ya no propone otra para el mismo producto.
  await expect(cand.locator('.proposal.kind-nforx')).toHaveCount(0);
  expect(errors).toEqual([]);
});
