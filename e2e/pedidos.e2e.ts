// Almacén › Pedidos (bloque 254): foto de la factura → plantilla (sin IA en el backend local: «Pegar texto» la ordena
// con las reglas) → borrador en la lista → detalle con la foto guardada → revisar y sumar al inventario.
import { expect, test } from '@playwright/test';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

// PNG de 1×1 (la foto de prueba; la app la achica y la guarda como JPG).
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const FACTURA = `DISTRIBUIDORA LOS ANDES S.A.C.
R.U.C. N° 20601234565
FACTURA ELECTRÓNICA
F001 - 00012345
Fecha de Emisión: 15/12/2026
CANT.  UNIDAD  DESCRIPCIÓN                    V. UNITARIO   IMPORTE
12     NIU     AGUA MINERAL 625 ML             0.8475        10.17
OP. GRAVADA                 S/ 10.17
I.G.V. (18%)                S/ 1.83
IMPORTE TOTAL               S/ 12.00`;

test('pedido nuevo: foto → plantilla → borrador → detalle → inventario', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Almacén', 'Pedidos');
  await expect(page.getByRole('heading', { name: 'Pedidos de proveedores' })).toBeVisible();
  const found: AxeFindings = {};
  await axeScreen(page, 'Pedidos', found);

  await page.locator('label', { hasText: 'Nuevo pedido: foto de la factura' }).locator('input[type=file]').setInputFiles({ name: 'factura.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  await expect(page.getByText('Este equipo no tiene IA')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Foto del comprobante' })).toBeVisible();
  await page.getByRole('button', { name: 'Pegar texto' }).click();
  await page.getByLabel('Texto del comprobante').fill(FACTURA);
  await page.getByRole('button', { name: 'Leer y llenar' }).click();
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/3q-almacen-pedido-plantilla.png`, fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Guardar borrador' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Borrador guardado' })).toContainText('súmalo al inventario');
  const row = page.getByRole('button', { name: /DISTRIBUIDORA LOS ANDES/ });
  await expect(row).toContainText('Factura F001-12345');
  await expect(row).toContainText('con foto');
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/3p-almacen-pedidos.png`, fullPage: true, animations: 'disabled' });
  await row.click();

  await expect(page.getByRole('heading', { name: 'Factura F001-12345' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Foto de Factura F001-12345' })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Agua mineral 625 ml/ })).toBeVisible();
  await axeScreen(page, 'Detalle del pedido', found);
  await page.getByRole('button', { name: 'Revisar y sumar al inventario' }).click();
  await page.getByRole('button', { name: 'Aplicar (ingresar mercadería)' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'aplicado' })).toBeVisible();
  await expect(page.getByRole('button', { name: /DISTRIBUIDORA LOS ANDES/ })).toContainText('En inventario');
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
