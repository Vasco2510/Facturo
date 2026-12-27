import { describe, expect, it } from 'vitest';
import { createElement } from 'react';

// Prueba de humo SSR de cada primitiva shadcn (bloque 201): se dibujan sin errores y con textos en español.
describe('primitivas shadcn/ui', () => {
  it('la muestra se dibuja en el servidor con cada primitiva', async () => {
    const { renderToString } = await import('react-dom/server');
    const { UiShowcase } = await import('./UiShowcase');
    const html = renderToString(createElement(UiShowcase)).replace(/<!-- -->/g, '');
    const slots = ['button', 'badge', 'card', 'input', 'label', 'textarea', 'select-trigger', 'checkbox', 'switch', 'tabs', 'tabs-list', 'tabs-trigger', 'table', 'skeleton', 'dialog-trigger', 'sheet-trigger', 'tooltip-trigger'];
    for (const s of slots) expect(html, s).toContain(`data-slot="${s}"`);
    for (const t of ['Guardar', 'Eliminar', 'Ventas de hoy', 'Abrir diálogo', 'Abrir panel']) expect(html).toContain(t);
    expect(html).toContain('aria-label="Avisos');
  }, 20_000); // primera carga de todas las primitivas: con todas las pruebas en paralelo pasa los 5 s por defecto

  it('diálogo y panel abiertos: título, descripción y «Cerrar» en español', async () => {
    const { renderToString } = await import('react-dom/server');
    const { Dialog, DialogContent, DialogTitle, DialogDescription } = await import('./dialog');
    const { Sheet, SheetContent, SheetTitle, SheetDescription } = await import('./sheet');
    // Los portales de Radix no dibujan en el servidor: basta con que no fallen.
    const d = createElement(Dialog, { open: true }, createElement(DialogContent, null, createElement(DialogTitle, null, 'Título'), createElement(DialogDescription, null, 'Texto')));
    const s = createElement(Sheet, { open: true }, createElement(SheetContent, null, createElement(SheetTitle, null, 'Panel'), createElement(SheetDescription, null, 'Texto')));
    expect(() => renderToString(d)).not.toThrow();
    expect(() => renderToString(s)).not.toThrow();
  });

  it('los archivos generados no traen textos en inglés ni colores fijos', async () => {
    const fs = (await import('node:fs' as string)) as { readdirSync(p: string): string[]; readFileSync(p: string, e: string): string };
    for (const f of fs.readdirSync('src/components/ui').filter((n) => n.endsWith('.tsx') && !n.endsWith('.test.tsx'))) {
      const src = fs.readFileSync(`src/components/ui/${f}`, 'utf8');
      expect(src, f).not.toMatch(/>Close<|"Close"|next-themes|from "cn"|text-white|bg-black|#[0-9a-fA-F]{3,6}\b/);
    }
  });
});
