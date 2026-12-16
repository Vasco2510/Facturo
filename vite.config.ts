import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { SW_FILE, precacheList, serviceWorkerSource } from './src/pwa/serviceWorker';

/** Genera dist/sw.js con la lista de archivos del build (ver src/pwa/serviceWorker.ts). */
function offlineServiceWorker(): Plugin {
  let base = '/';
  return {
    name: 'pos-offline-sw',
    apply: 'build',
    configResolved(c) {
      base = c.base;
    },
    generateBundle(_opts, bundle) {
      const files = precacheList([...Object.keys(bundle), 'index.html', 'manifest.webmanifest', 'icon.svg'], base);
      this.emitFile({ type: 'asset', fileName: SW_FILE, source: serviceWorkerSource(files, base) });
    },
  };
}

// `npm run dev:phone` sirve por HTTPS en la red local: la cámara del celular solo funciona con HTTPS.
export default defineConfig(({ mode }) => ({
  plugins: [react(), offlineServiceWorker(), ...(mode === 'phone' ? [basicSsl()] : [])],
  test: { environment: 'node' },
}));
