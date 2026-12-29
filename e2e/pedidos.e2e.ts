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

// Bloque 262: la factura leída queda en el almacén «por procesar»; luego se procesa producto a producto con las
// sugerencias, se puede dejar a medias y se termina sumándola al inventario. El backend local no tiene IA: la lectura
// la deja el e2e en la llave de desarrollo `pos-app/e2e-lectura` (solo existe en el servidor de desarrollo).
const LECTURA = {
  supplierName: 'DISTRIBUIDORA DEL SUR S.A.C.',
  supplierRuc: '20601234565',
  number: 'F002-88',
  issuedOn: '2026-12-20',
  pricesIncludeIgv: true,
  subtotalCents: 1000,
  igvCents: 180,
  totalCents: 1180,
  lines: [
    { description: 'DETERG ROPA 900GR', quantity: 2, unitLabel: 'UND', amountCents: 1180 },
    { description: 'FLETE', quantity: 1, amountCents: 500 },
  ],
  via: 'IA (prueba e2e)',
};

test('almacén de facturas: por procesar → paso a paso con sugerencias → inventario', async ({ page }, info) => {
  const errors = collectPageErrors(page);
  await page.addInitScript((v) => localStorage.setItem('pos-app/e2e-lectura', v), JSON.stringify(LECTURA));
  await enterAsOwner(page);
  await goTo(page, 'Almacén', 'Pedidos');
  const found: AxeFindings = {};

  await page.locator('label', { hasText: 'Nuevo pedido: foto de la factura' }).locator('input[type=file]').setInputFiles({ name: 'factura.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  await expect(page.getByRole('status').filter({ hasText: 'Guardada en el almacén' })).toContainText('Por procesar (2 líneas)');
  await page.getByRole('button', { name: 'Procesar después' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'pedido' }).first()).toContainText('1 factura por procesar');
  const row = page.getByRole('button', { name: /DISTRIBUIDORA DEL SUR/ });
  await expect(row).toContainText('Por procesar (2 líneas)');
  await expect(row).toContainText('con foto');
  await row.click();
  await page.getByRole('button', { name: 'Procesar producto a producto' }).click();

  const first = page.getByRole('article', { name: 'DETERG ROPA 900GR' });
  await expect(first.getByText('¿Es alguno de estos?')).toBeVisible();
  await axeScreen(page, 'Almacén paso a paso', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/3r-almacen-sugerencias.png`, fullPage: true, animations: 'disabled' });
  await first.getByRole('button', { name: /Detergente 900 g/ }).click();
  for (let i = 0; i < 3; i++) await first.getByRole('button', { name: /^Es correcto:/ }).click();
  await first.getByRole('button', { name: 'Registrar en BD' }).click();
  await expect(first.getByText('Registrado en el pedido.')).toBeVisible();

  // Se deja a medias y se retoma: lo registrado sigue registrado.
  await page.getByRole('button', { name: 'Volver a los pedidos' }).click();
  await expect(page.getByRole('button', { name: /DISTRIBUIDORA DEL SUR/ })).toContainText('En proceso (1 de 2)');
  await page.getByRole('button', { name: /DISTRIBUIDORA DEL SUR/ }).click();
  await page.getByRole('button', { name: 'Seguir producto a producto' }).click();
  await expect(page.getByRole('article', { name: 'DETERG ROPA 900GR' }).getByText('Registrado en el pedido.')).toBeVisible();
  await page.getByRole('article', { name: 'FLETE' }).getByRole('button', { name: /Omitir esta línea/ }).click();
  await expect(page.getByRole('article', { name: 'FLETE' }).getByText('Omitido')).toBeVisible();

  await page.getByRole('button', { name: 'Revisar y sumar al inventario (1)' }).click();
  await page.getByRole('button', { name: 'Aplicar (ingresar mercadería)' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'aplicado' })).toBeVisible();
  await expect(page.getByRole('button', { name: /DISTRIBUIDORA DEL SUR/ })).toContainText('En inventario');
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
