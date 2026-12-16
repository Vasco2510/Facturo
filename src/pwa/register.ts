import { SW_FILE } from './serviceWorker';

/**
 * Registra el service worker solo en producción (en desarrollo estorbaría a la recarga en caliente).
 * Avisa cuando hay una versión nueva esperando, para que el cajero decida cuándo aplicarla.
 */
export function registerServiceWorker(onUpdateReady: (apply: () => void) => void): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(import.meta.env.BASE_URL + SW_FILE)
      .then((reg) => {
        const offer = (w: ServiceWorker) => {
          onUpdateReady(() => {
            navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
            w.postMessage('SKIP_WAITING');
          });
        };
        // Solo es "actualización" si ya había una versión controlando la página.
        if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          w?.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
          });
        });
      })
      .catch(() => {
        // Sin service worker la app sigue funcionando con internet.
      });
  });
}

// Aviso de versión nueva para la interfaz: una sola función "aplicar" y quien quiera escucharla.
let pending: (() => void) | null = null;
const listeners = new Set<(apply: (() => void) | null) => void>();

export function startOfflineSupport(): void {
  registerServiceWorker((apply) => {
    pending = apply;
    listeners.forEach((l) => l(apply));
  });
}

export function onUpdateReady(l: (apply: (() => void) | null) => void): () => void {
  listeners.add(l);
  l(pending);
  return () => listeners.delete(l);
}
