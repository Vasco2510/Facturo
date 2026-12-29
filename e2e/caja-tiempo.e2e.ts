// Bloque 209: cuánto tarda la Caja entre el Enter del lector y la línea nueva en la venta (medido dentro de la página:
// desde el keydown hasta que el DOM de la lista cambia, con requestAnimationFrame para contar el pintado). Escribe la
// mediana y el peor en .cache/medicion/caja-<proyecto>.json para comparar antes/después; falla solo si pasa de 250 ms.
import { expect, test } from '@playwright/test';
import { internalEAN13 } from '../src/domain/barcode';
import { enterAsOwner, goTo } from './helpers';

test('escanear → la línea aparece en la venta (medición)', async ({ page }, info) => {
  test.skip(info.project.name.endsWith('oscuro'), 'el tiempo no depende del color');
  await enterAsOwner(page);
  await goTo(page, 'Caja');
  const field = page.getByLabel('Código de barras');
  await expect(field).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __t: number[]; __start: number };
    w.__t = [];
    w.__start = 0;
    window.addEventListener('keydown', (e) => { if (e.key === 'Enter') w.__start = performance.now(); }, true);
    new MutationObserver(() => {
      if (!w.__start) return;
      const start = w.__start;
      w.__start = 0;
      requestAnimationFrame(() => w.__t.push(performance.now() - start));
    }).observe(document.querySelector('main') ?? document.body, { childList: true, subtree: true });
  });
  // 10 productos del ejemplo (códigos internos 1…10): cada uno es una línea nueva en la venta.
  const count = () => page.evaluate(() => (window as unknown as { __t: number[] }).__t.length);
  for (let n = 1; n <= 10; n++) {
    const before = await count();
    await field.fill(internalEAN13(n));
    await field.press('Enter');
    await expect.poll(count).toBeGreaterThan(before);
    await page.waitForTimeout(80); // que termine el pintado y no se mezcle con el siguiente
  }
  await expect(page.locator('ul.cart > li')).toHaveCount(10);
  // Primer tiempo de cada lectura (el que cuenta para quien vende): uno por Enter.
  const times = await page.evaluate(() => (window as unknown as { __t: number[] }).__t.slice());
  const sorted = [...times].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const worst = sorted[sorted.length - 1];
  const fs = await import('node:fs');
  fs.mkdirSync('.cache/medicion', { recursive: true });
  fs.writeFileSync(`.cache/medicion/caja-${info.project.name}.json`, JSON.stringify({ median, worst, times: sorted.map((t) => Math.round(t)) }, null, 1));
  console.log(`[${info.project.name}] escanear → línea: mediana ${median.toFixed(0)} ms, peor ${worst.toFixed(0)} ms`);
  expect(median).toBeLessThan(250);
});
