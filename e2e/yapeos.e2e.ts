// Bloque 267: el buzón de yapeos. Se activa en Configuración, el «celular» reenvía una notificación de Yape y el
// cobro con Yape la reconoce (llena la referencia); el cierre de caja la suma.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

test('activar avisos, recibir un yapeo y verlo en el cobro y en el cierre', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'no depende del color');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Equipo', 'Configuración');
  // El cobro con Yape necesita el número (o el QR) para mostrarse.
  await page.locator('summary', { hasText: 'Cobro con Yape' }).click(); // bloque 213: secciones plegables
  await page.getByLabel('Celular de Yape').fill('987654321');
  await page.locator('form').filter({ hasText: 'Cobro con Yape' }).getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText('Configuración guardada')).toBeVisible();

  const card = page.getByRole('region', { name: 'Avisos de yapeos' });
  await card.getByRole('button', { name: 'Activar avisos de yapeos' }).click();
  const url = await card.getByLabel(/^Dirección para la app de reenvío/).inputValue();
  await card.getByRole('button', { name: 'Ver clave' }).click();
  const token = await card.getByLabel(/^Clave/).inputValue();
  expect(url).toMatch(/\/api\/yapeos\/[A-Za-z0-9_-]{22}$/);
  const found: AxeFindings = {};
  await axeScreen(page, 'Avisos de yapeos', found);
  expect(found).toEqual({});

  await goTo(page, 'Caja');
  const scan = page.getByLabel('Código de barras');
  await scan.fill(internalEAN13(1)); // Arroz extra 1 kg (S/ 4.80)
  await scan.press('Enter');
  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Yape', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Cobro con Yape' });
  await expect(panel).toContainText('Esperando el aviso del yapeo');

  // El celular del negocio (otra app: sin Origin) reenvía la notificación de Yape.
  const sent = await page.request.post(url, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    data: { title: 'Yape', text: 'Ana Ruiz te envió un pago por S/ 4.80. El código de seguridad es: 321' },
  });
  expect(sent.status()).toBe(201);
  await expect(panel).toContainText('Llegó S/ 4.80 de Ana Ruiz · código 321', { timeout: 10_000 });
  await expect(page.getByLabel('Número de operación')).toHaveValue('Yape de Ana Ruiz · cód. 321');
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/1f-yapeo-recibido.png`, animations: 'disabled' });
  await page.getByRole('button', { name: 'Confirmar venta' }).click();
  await expect(page.getByText(/Venta #1 registrada/)).toBeVisible();
  await page.getByRole('button', { name: 'Listo', exact: true }).click();

  await goTo(page, 'Cuentas', 'Cierre');
  await expect(page.getByText('Yapeos avisados por el celular')).toBeVisible();
  await expect(page.locator('main')).toContainText('Cuadra: lo avisado por Yape es igual a lo cobrado con Yape.', { timeout: 10_000 });
  await expect(page.locator('main')).toContainText('Ana Ruiz');
  expect(errors).toEqual([]);
});
