// Bloque 214: styles.css no guarda reglas que ya no usa nadie. Cada clase de styles.css tiene que aparecer en el código
// de src/ (o en index.html / diseno.html): literal («cart-line») o armada con plantilla (`heat-${nivel}` cubre heat-1…).
// Al borrar o renombrar una clase en un componente, borra también su CSS.
import { describe, expect, it } from 'vitest';

interface NodeFs {
  readFileSync(p: string, enc: 'utf8'): string;
  readdirSync(p: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
}

/** Piezas del sistema de diseño listas para usar aunque hoy ninguna pantalla las use (documentadas en CLAUDE.md). */
const RESERVED = new Set(['curve-divider', 'flip', 'on-bg', 'on-header']);

/** Clases de una hoja de estilos (sin comentarios, url() ni números decimales). */
export function cssClasses(css: string): Set<string> {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, '').replace(/\d*\.\d+/g, '');
  return new Set([...clean.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map((m) => m[1]));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ¿La clase aparece en el código? Literal o como `prefijo-${…}` de una plantilla. */
export function classUsed(name: string, code: string): boolean {
  if (new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`).test(code)) return true;
  const parts = name.split('-');
  for (let i = parts.length - 1; i > 0; i--) if (code.includes(`${parts.slice(0, i).join('-')}-\${`)) return true;
  return false;
}

describe('CSS sin uso (bloque 214)', () => {
  it('cssClasses y classUsed', () => {
    expect([...cssClasses('/* .nada */ .a, .b-c:hover { margin: 0.5rem; background: url(x.png) } .d.e > .f {}')].sort()).toEqual(['a', 'b-c', 'd', 'e', 'f']);
    expect(classUsed('heat-3', 'className={`heat-${n}`}')).toBe(true);
    expect(classUsed('cart', 'className="cart compact"')).toBe(true);
    expect(classUsed('cart', 'className="cart-line"')).toBe(false);
  });

  it('cada clase de styles.css se usa en src/ (o está reservada)', async () => {
    const fsName = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsName)) as NodeFs;
    const parts: string[] = [fs.readFileSync('index.html', 'utf8'), fs.readFileSync('diseno.html', 'utf8')];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(p);
        else if (/\.(tsx|ts)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) parts.push(fs.readFileSync(p, 'utf8'));
      }
    };
    walk('src');
    const code = parts.join('\n');
    const unused = [...cssClasses(fs.readFileSync('src/styles.css', 'utf8'))].filter((c) => !RESERVED.has(c) && !classUsed(c, code)).sort();
    expect(unused, `Clases de styles.css que nadie usa (bórralas):\n${unused.join('\n')}`).toEqual([]);
  });
});
