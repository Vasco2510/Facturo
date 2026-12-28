// Bloque 170: Vitrina › Ordenar catálogo. Los productos de ejemplo no tienen categoría: las reglas la proponen en lote;
// se desmarca uno, se aplican los demás y solo queda ese. Axe sin hallazgos; captura 2-vitrina-ordenar.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('Ordenar catálogo: propuesta en lote, se aplica solo lo marcado', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  const found: AxeFindings = {};
  await enterAsOwner(page);
  await goTo(page, 'Vitrina', 'Ordenar catálogo');

  const agua = page.locator('.tidy-list li', { hasText: 'Agua mineral 625 ml' });
  await expect(agua).toContainText('Bebidas');
  await expect(page.getByText(/^\d+ propuestas/)).toBeVisible();
  await axeScreen(page, 'Ordenar catálogo', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/2-vitrina-ordenar.png`, fullPage: true, animations: 'disabled' });

  const total = await page.locator('.tidy-list li').count();
  await agua.getByRole('checkbox').uncheck();
  await page.getByRole('button', { name: `Aplicar ${total - 1} marcadas` }).click();
  await expect(page.getByRole('status')).toContainText(`${total - 1} productos ordenados`);
  await expect(page.locator('.tidy-list li')).toHaveCount(1);
  await expect(page.locator('.tidy-list li')).toContainText('Agua mineral 625 ml');

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
