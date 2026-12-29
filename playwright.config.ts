// Pruebas en un navegador real (bloque 197). `npm run e2e`. Las capturas quedan en .cache/capturas/ (fuera del repo).
// Siempre con el backend local y datos de ejemplo: nunca toca la nube del dueño aunque .env.local diga supabase
// (las variables del proceso ganan a los archivos .env en Vite).
import { defineConfig, devices } from '@playwright/test';

const PORT = 5180;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts', // no «.test.ts» ni «.spec.ts»: así Vitest no las toma
  outputDir: '.cache/playwright/resultados',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  // En CI (bloque 216) un reintento: lo intermitente queda marcado «flaky» en el informe sin tumbar la corrida.
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  reporter: [['list'], ['html', { outputFolder: '.cache/playwright/informe', open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'es-PE',
    timezoneId: 'America/Lima',
    trace: 'retain-on-failure',
    // Cámara falsa (bloque 222): la Caja puede abrir la cámara en las pruebas; no lee códigos, se escriben en el campo.
    permissions: ['camera'],
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
  },
  projects: [
    { name: 'pc-claro', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, colorScheme: 'light' } },
    { name: 'pc-oscuro', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, colorScheme: 'dark' } },
    { name: 'celular-claro', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, colorScheme: 'light' } },
    { name: 'celular-oscuro', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, colorScheme: 'dark' } },
  ],
  webServer: [
    {
      command: `npx vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_BACKEND: 'local', VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' },
    },
    // Bloque 218: la demo (modo «demo», datos ficticios en memoria) para e2e/demo.e2e.ts.
    {
      command: `npx vite --mode demo --port ${PORT + 1} --strictPort`,
      url: `http://localhost:${PORT + 1}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_BACKEND: 'local', VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' },
    },
  ],
});
