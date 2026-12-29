/**
 * Service worker propio, sin paquetes: se genera en `vite build` con la lista exacta de archivos
 * del build, para que la caja abra y venda sin internet.
 *
 * - Instala: guarda todos los archivos del build en una caché con la versión del build.
 * - Navegación (abrir la app o recargar): intenta la red y, si no hay, sirve el index.html guardado.
 * - Archivos de la app (mismo origen): primero la caché; lo que no esté se pide a la red y se guarda.
 * - Otros orígenes (p. ej. Supabase más adelante): no se tocan.
 * - Una versión nueva espera a que el cajero la acepte (mensaje SKIP_WAITING), para no cambiar la app a media venta.
 */
export const SW_FILE = 'sw.js';
export const CACHE_PREFIX = 'pos-app-';

/** Archivos que se guardan al instalar: todo lo del build salvo mapas y el propio service worker. */
/**
 * Archivos de `public/` que también se guardan para usar sin internet (bloque 220: el pitido de caja). Los nombres no
 * llevan hash: si uno cambia de contenido, cambiarle el nombre para que los equipos lo descarguen de nuevo.
 */
export const PUBLIC_PRECACHE = ['index.html', 'manifest.webmanifest', 'icon.svg', 'sounds/pitido-caja.wav'];

export function precacheList(fileNames: string[], base = '/'): string[] {
  const files = fileNames.filter((f) => !f.endsWith('.map') && f !== SW_FILE).map((f) => base + f.replace(/^\//, ''));
  return [...new Set([base, ...files])].sort();
}

/** Versión estable: cambia solo si cambia la lista de archivos (los nombres llevan hash del contenido). */
export function buildVersion(files: string[]): string {
  let h = 2166136261;
  for (const ch of files.join('|')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function serviceWorkerSource(files: string[], base = '/'): string {
  const version = buildVersion(files);
  return `// Generado en el build. No editar a mano: ver src/pwa/serviceWorker.ts
const CACHE = ${JSON.stringify(CACHE_PREFIX + version)};
const FILES = ${JSON.stringify(files)};
const INDEX = ${JSON.stringify(base + 'index.html')};
const BASE = ${JSON.stringify(base)};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(${JSON.stringify(CACHE_PREFIX)}) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  // Las rutas del servidor (precios en vivo, carrito en vivo: bloque 255) nunca salen de la caché: siempre a la red.
  if (url.pathname.startsWith(BASE + 'api/')) return;
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.open(CACHE).then((c) => c.match(INDEX).then((r) => r || c.match(BASE)))),
    );
    return;
  }
  event.respondWith(
    caches.open(CACHE).then((c) =>
      c.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') c.put(req, res.clone());
        return res;
      })),
    ),
  );
});
`;
}
