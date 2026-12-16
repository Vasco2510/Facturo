import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * Imprime un elemento con el diálogo del navegador. Lo monta en un contenedor aparte
 * (el CSS de impresión oculta todo lo demás) y, si se pide, agrega una regla @page
 * propia (por ejemplo A4 para etiquetas), que gana a la de 80 mm del ticket.
 */
export function printElement(element: ReactNode, opts: { pageCss?: string; className?: string } = {}) {
  const host = document.createElement('div');
  host.className = ['print-root', opts.className].filter(Boolean).join(' ');
  document.body.appendChild(host);
  let style: HTMLStyleElement | null = null;
  if (opts.pageCss) {
    style = document.createElement('style');
    style.textContent = `@media print { @page { ${opts.pageCss} } }`;
    document.head.appendChild(style);
  }
  const root = createRoot(host);
  root.render(element);
  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    root.unmount();
    host.remove();
    style?.remove();
  };
  window.addEventListener('afterprint', cleanup);
  // Espera a que React pinte (y carguen las imágenes) antes de abrir el diálogo.
  setTimeout(() => window.print(), 150);
}
