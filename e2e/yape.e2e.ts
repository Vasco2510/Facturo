// Bloque 266: el dueño sube la foto de su QR de Yape en Configuración; la app lo lee y, al cobrar con Yape, lo muestra
// grande con el monto, el número y el titular.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

const QR_TEXT = '00020101021139440010pe.yape.qr0105YAPE52045411530360463041A2B';

test('subir el QR de Yape y verlo al cobrar con Yape', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Equipo', 'Configuración');

  // Una «captura» del QR: se dibuja en un canvas de la página y se sube como PNG.
  // El codificador se carga desde el servidor de Vite (en Node el paquete de zxing no se importa como módulo).
  const png = await page.evaluate(async (text) => {
    const { qrMatrix, QR_QUIET: quiet } = await import(/* @vite-ignore */ '/src/domain/qr.ts');
    const m: boolean[][] = qrMatrix(text, 'M');
    const scale = 8;
    const size = (m.length + quiet * 2) * scale;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, size, size);
    g.fillStyle = '#000';
    m.forEach((row, y) => row.forEach((on, x) => on && g.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale)));
    return c.toDataURL('image/png').split(',')[1];
  }, QR_TEXT);
  await page.locator('summary', { hasText: 'Cobro con Yape' }).click(); // bloque 213: secciones plegables
  await page.getByLabel('Foto o captura de tu QR de Yape').setInputFiles({ name: 'mi-qr-yape.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByText('QR leído. Revisa la vista previa')).toBeVisible();
  await page.getByLabel('Celular de Yape').fill('987 654 321');
  await page.getByLabel('Titular (como sale en Yape)').fill('Víctor E. P.');
  await page.locator('form').filter({ hasText: 'Cobro con Yape' }).getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText('Configuración guardada')).toBeVisible();

  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(1)); // Arroz extra 1 kg (S/ 4.80)
  await scan.press('Enter');
  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Yape', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Cobro con Yape' });
  await expect(panel).toContainText('Yapea S/ 4.80');
  await expect(panel).toContainText('987 654 321');
  await expect(panel).toContainText('Víctor E. P.');
  const qr = panel.getByRole('img', { name: 'QR de Yape de la tienda' });
  await expect(qr).toBeVisible();
  expect((await qr.boundingBox())!.width).toBeGreaterThanOrEqual(200);
  const found: AxeFindings = {};
  await axeScreen(page, 'Cobro con Yape', found);
  expect(found).toEqual({});
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/1e-cobro-yape.png`, animations: 'disabled' });
  await page.getByLabel('Número de operación').fill('12345678');
  await page.getByRole('button', { name: 'Confirmar venta' }).click();
  await expect(page.getByText(/Venta #1 registrada/)).toBeVisible();
  expect(errors).toEqual([]);
});
