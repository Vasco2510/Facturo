// Bloque 268: lector de código de barras de pistola o de mesa (escribe como teclado: teclas cada pocos ms + Enter).
// El código llega a la pantalla abierta aunque el foco esté en un botón o en otro campo; el Enter no «toca» el botón;
// durante el cobro se avisa; fuera de las pantallas que escanean sale la consulta de precio con «Vender».
import { expect, test, type Page } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { axeScreen, type AxeFindings } from './axe';
import { collectPageErrors, enterAsOwner, goTo } from './helpers';

const ARROZ = internalEAN13(1); // «Arroz extra 1 kg» del catálogo de ejemplo
const AZUCAR = internalEAN13(2);

/**
 * Lo que hace una pistola: los dígitos cada 5 ms y Enter. Bloque 210: se mandan por CDP con su hora de llegada
 * (`timestamp`) sin esperar a que la página dibuje cada tecla, como el hardware. `keyboard.type` espera a que se procese
 * cada una, y en un equipo cargado eso las separaba 140 ms: el detector (que usa `e.timeStamp`, la hora de llegada)
 * las veía como tecleo humano aunque un lector real llegue junto.
 */
async function scan(page: Page, code: string) {
  const cdp = await page.context().newCDPSession(page);
  const t0 = Date.now() / 1000;
  const sent: Promise<unknown>[] = [];
  [...code].forEach((ch, i) => {
    const vk = ch.toUpperCase().charCodeAt(0);
    const at = t0 + (i * 5) / 1000;
    sent.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: vk, timestamp: at }));
    sent.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, windowsVirtualKeyCode: vk, timestamp: at + 0.002 }));
  });
  const end = t0 + (code.length * 5) / 1000;
  sent.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13, timestamp: end }));
  sent.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, timestamp: end + 0.002 }));
  await Promise.all(sent);
  await cdp.detach();
}

test('el lector llega a la pantalla abierta desde donde esté el foco', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('celular'), 'El lector de pistola o de mesa va en una PC');
  const errors = collectPageErrors(page);
  // El servidor de desarrollo redibuja en cada tecla y en esta máquina las teclas «del lector» llegan a 20–90 ms: se usa
  // el margen que se elegiría para un equipo lento (bloque 269). Con un lector real llegan a pocos ms.
  await page.addInitScript(() => localStorage.setItem('pos-app/scanner', JSON.stringify({ maxGapMs: 80 })));
  await enterAsOwner(page);

  // En Inicio no se escanea: sale la consulta de precio y «Vender» lo lleva a la Caja.
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await scan(page, ARROZ);
  const peek = page.getByRole('dialog', { name: 'Consulta de precio' });
  await expect(peek).toBeVisible();
  await expect(peek).toContainText('Arroz extra 1 kg');
  await expect(peek).toContainText('S/ 4.80');
  const found: AxeFindings = {};
  await axeScreen(page, 'Consulta de precio', found);
  await page.screenshot({ path: `.cache/capturas/${info.project.name}/0c-consulta-precio.png`, animations: 'disabled' });
  await peek.getByRole('button', { name: 'Vender' }).click();
  const cart = page.locator('ul.cart');
  await expect(cart).toContainText('Arroz');

  // Con el foco en «Escanear»: el Enter del lector no abre la cámara y el producto entra.
  const camara = page.getByRole('button', { name: 'Escanear', exact: true });
  await camara.focus();
  await scan(page, AZUCAR);
  await expect(cart).toContainText('Azúcar');
  await expect(page.getByRole('dialog', { name: /Cámara/ })).toHaveCount(0);

  // Durante el cobro: avisa y no agrega.
  await page.getByRole('button', { name: /Cobrar/ }).filter({ visible: true }).first().click();
  const pay = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: /Cobrar S\// }) });
  await expect(pay).toBeVisible();
  await page.locator('body').press('Shift'); // sin cambiar el foco del diálogo
  await scan(page, ARROZ);
  await expect(pay).toContainText('Termina o cancela el cobro antes de leer otro producto.');
  await expect(pay).toBeVisible();
  await page.keyboard.press('Escape');

  // Productos con el formulario abierto y el foco en «Nombre»: el nombre queda como estaba y el código va a su campo.
  await goTo(page, 'Vitrina', 'Productos');
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  const form = page.getByRole('form', { name: 'Nuevo producto' });
  const nombre = form.getByLabel('Nombre');
  await nombre.click();
  await page.keyboard.type('Gaseosa', { delay: 120 }); // una persona
  await page.waitForTimeout(400); // y una pausa antes de tomar el lector
  const nuevo = internalEAN13(908);
  await scan(page, nuevo);
  await expect(nombre).toHaveValue('Gaseosa');
  await expect(form.getByLabel('Código de barras (escanéalo aquí)')).toHaveValue(nuevo);
  // Una persona que escribe un número y Enter en un campo normal no dispara nada.
  await expect(page.getByRole('dialog', { name: 'Consulta de precio' })).toHaveCount(0);

  expect(found).toEqual({});
  expect(errors).toEqual([]);
});

test('probar el lector en Equipo › Configuración y usar lo recomendado', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('celular'), 'El lector de pistola o de mesa va en una PC');
  const errors = collectPageErrors(page);
  await enterAsOwner(page);
  await goTo(page, 'Equipo', 'Configuración');
  const card = page.getByRole('region', { name: 'Lector de código de barras (pistola o de mesa)' });
  await card.scrollIntoViewIfNeeded();
  const probe = card.getByLabel('Prueba del lector: lee un código aquí');
  await probe.click();
  await scan(page, ARROZ);
  const diag = card.locator('.scanner-diag');
  await expect(diag).toContainText(`Leído: ${ARROZ}`);
  await expect(diag).toContainText('terminó con Enter');
  await expect(diag).toContainText('Código de producto válido.');
  // El código de la prueba no abre la consulta de precio.
  await expect(page.getByRole('dialog', { name: 'Consulta de precio' })).toHaveCount(0);
  const found: AxeFindings = {};
  await axeScreen(page, 'Probar lector', found);
  await card.screenshot({ path: `.cache/capturas/${info.project.name}/6c-equipo-lector.png`, animations: 'disabled' });

  // Un lector programado con Tab: lo detecta y lo deja configurado con un toque.
  await probe.click();
  await page.keyboard.type(AZUCAR, { delay: 5 });
  await page.keyboard.press('Tab');
  await expect(diag).toContainText('terminó con Tab');
  await card.getByRole('button', { name: 'Usar lo recomendado' }).click();
  await expect(card.getByRole('status').filter({ hasText: 'Se aplicó lo recomendado' })).toBeVisible();
  await expect(card.getByLabel('El lector termina con')).toHaveValue('tab');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pos-app/scanner') ?? '{}').suffix)).toBe('tab');
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});

test('lector de mesa por puerto serie (Web Serial con un puerto falso)', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('celular'), 'El lector de mesa va en una PC');
  const errors = collectPageErrors(page);
  // Un puerto serie de mentira: lo que se «lee» se empuja con window.__serialPush.
  await page.addInitScript(() => {
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    let granted = false;
    const port = {
      readable: new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) }),
      open: async () => {},
      close: async () => {},
      getInfo: () => ({ usbVendorId: 0x0c2e, usbProductId: 0x0b61 }),
    };
    (window as unknown as { __serialPush: (t: string) => void }).__serialPush = (t) => controller?.enqueue(new TextEncoder().encode(t));
    Object.defineProperty(navigator, 'serial', {
      value: {
        requestPort: async () => ((granted = true), port),
        getPorts: async () => (granted ? [port] : []),
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
  });
  const push = (t: string) => page.evaluate((x) => (window as unknown as { __serialPush: (t: string) => void }).__serialPush(x), t);
  await enterAsOwner(page);
  await goTo(page, 'Equipo', 'Configuración');
  const card = page.getByRole('region', { name: 'Lector de código de barras (pistola o de mesa)' });
  await card.getByRole('button', { name: 'Conectar lector serie' }).click();
  await expect(card.getByRole('status').filter({ hasText: 'Conectado: Lector USB serie 0C2E:0B61 a 9600 baudios' })).toBeVisible();
  const found: AxeFindings = {};
  await axeScreen(page, 'Lector serie conectado', found);

  // En una pantalla que no escanea: la lectura (llega partida en dos pedazos) abre la consulta de precio.
  await push(ARROZ.slice(0, 5));
  await push(`${ARROZ.slice(5)}\r\n`);
  const peek = page.getByRole('dialog', { name: 'Consulta de precio' });
  await expect(peek).toContainText('Arroz extra 1 kg');
  await peek.getByRole('button', { name: 'Cerrar' }).click();
  await expect(card.getByRole('status').filter({ hasText: '1 lectura' })).toBeVisible();

  // En la Caja entra a la venta (la conexión sigue abierta al cambiar de pantalla).
  await goTo(page, 'Caja');
  await push(`${AZUCAR}\r\n`);
  await expect(page.locator('ul.cart')).toContainText('Azúcar');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pos-app/scanner-serial') ?? '{}'))).toEqual({ auto: true, baudRate: 9600 });
  expect(found).toEqual({});
  expect(errors).toEqual([]);
});
