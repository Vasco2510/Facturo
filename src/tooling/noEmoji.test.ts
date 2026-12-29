// Bloque 230: las pantallas no usan emojis (se ven informales y cambian de dibujo y color según el teléfono). Se usan
// los íconos de un color de components/Ico.tsx. Los comentarios no cuentan.
import { describe, expect, it } from 'vitest';

interface NodeFs {
  readFileSync(p: string, enc: 'utf8'): string;
  readdirSync(p: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
}

const EMOJI = /\p{Extended_Pictographic}/u;

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

describe('sin emojis en la interfaz', () => {
  it('ni las pantallas ni los textos de dominio que se muestran tienen emojis', async () => {
    const fsName = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsName)) as NodeFs;
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(p);
        else if (/\.(tsx|ts)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(p);
      }
    };
    walk('src');
    const found: string[] = [];
    for (const f of files) {
      stripComments(fs.readFileSync(f, 'utf8'))
        .split('\n')
        .forEach((line, i) => {
          if (EMOJI.test(line)) found.push(`${f}:${i + 1}: ${line.trim().slice(0, 80)}`);
        });
    }
    expect(found, `Emojis en la interfaz (usa <Ico>):\n${found.join('\n')}`).toEqual([]);
  });
});
