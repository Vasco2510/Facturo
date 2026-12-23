// El pitido grabado de caja (bloque 220) se descarga y el navegador lo decodifica: si no, la app caería al tono sintético.
import { expect, test } from '@playwright/test';
import { SCAN_SAMPLE_FILE } from '../src/scanner/beep';

test('el pitido de caja se descarga y se decodifica en el navegador', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc-claro', 'no depende del tamaño ni del color');
  await page.goto('/');
  const seconds = await page.evaluate(async (file) => {
    const bytes = await (await fetch(file)).arrayBuffer();
    const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes);
    return buf.duration;
  }, SCAN_SAMPLE_FILE);
  expect(seconds).toBeGreaterThan(0.08);
  expect(seconds).toBeLessThan(0.4);
});
