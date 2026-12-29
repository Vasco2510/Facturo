import { describe, expect, it } from 'vitest';
import { createElement } from 'react';

// Prueba de humo SSR de los componentes de Facturo (bloque 202). La lógica está probada en domain/uiKit.test.ts.
describe('componentes de Facturo', () => {
  it('el catálogo se dibuja con cada componente y estado', async () => {
    const { renderToString } = await import('react-dom/server');
    const { DesignCatalog } = await import('./DesignCatalog');
    const html = renderToString(createElement(DesignCatalog)).replace(/<!-- -->/g, '');
    for (const s of ['page-header', 'section', 'field', 'stat-card', 'empty-state', 'table', 'badge']) expect(html, s).toContain(`data-slot="${s}"`);
    for (const t of ['Catálogo de componentes', 'Precio de venta', '3.50', 'Stock bajo', 'Aún no hay productos', 'Anular venta']) expect(html).toContain(t);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toMatch(/aria-sort="none"/);
  }, 20_000); // primera carga de todas las primitivas: con todas las pruebas en paralelo pasa los 5 s por defecto

  it('Field enlaza ayuda y error con aria-describedby (error primero)', async () => {
    const { renderToString } = await import('react-dom/server');
    const { Field } = await import('./index');
    const html = renderToString(createElement(Field, { label: 'Código', help: 'EAN-13', error: 'Muy corto', id: 'cod', children: (p) => createElement('input', p) }));
    expect(html).toContain('for="cod"');
    expect(html).toContain('aria-describedby="cod-error cod-ayuda"');
    expect(html).toContain('id="cod-error"');
  });

  it('los componentes no usan colores fijos', async () => {
    const fs = (await import('node:fs' as string)) as { readdirSync(p: string): string[]; readFileSync(p: string, e: string): string };
    for (const f of fs.readdirSync('src/components/facturo').filter((n) => n.endsWith('.tsx') && !n.endsWith('.test.tsx'))) {
      const src = fs.readFileSync(`src/components/facturo/${f}`, 'utf8');
      expect(src, f).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|(?:bg|text|border)-(?:red|green|blue|gray|slate|white|black)-?/i);
    }
  });
});
