import { describe, expect, it } from 'vitest';
import { budgetProblems, budgetSummary, initialLoad, INITIAL_BUDGET, type BuiltFile } from './bundleBudget';

const files: BuiltFile[] = [
  { fileName: 'index.js', kind: 'chunk', bytes: 1000, isEntry: true, imports: ['vendor.js'], css: ['index.css'] },
  { fileName: 'vendor.js', kind: 'chunk', bytes: 500, imports: ['index.js', 'shared.js'] },
  { fileName: 'shared.js', kind: 'chunk', bytes: 100 },
  { fileName: 'boleta.js', kind: 'chunk', bytes: 9000, css: ['boleta.css'] }, // solo por import(): no cuenta
  { fileName: 'index.css', kind: 'asset', bytes: 300 },
  { fileName: 'boleta.css', kind: 'asset', bytes: 700 },
  { fileName: 'icon.png', kind: 'asset', bytes: 5000 },
];

describe('presupuesto de la carga inicial (bloque 214)', () => {
  it('suma la entrada, sus imports estáticos en cadena (sin repetir ciclos) y su CSS', () => {
    const load = initialLoad(files);
    expect(load.js).toEqual(['index.js', 'shared.js', 'vendor.js']);
    expect(load.css).toEqual(['index.css']);
    expect(load.jsBytes).toBe(1600);
    expect(load.cssBytes).toBe(300);
  });

  it('dentro del tope no hay problemas; pasarse lo dice con el tamaño y los archivos', () => {
    const load = initialLoad(files);
    expect(budgetProblems(load, { jsBytes: 1600, cssBytes: 300 })).toEqual([]);
    const over = budgetProblems(load, { jsBytes: 1599, cssBytes: 299 });
    expect(over).toHaveLength(2);
    expect(over[0]).toContain('JS inicial');
    expect(over[0]).toContain('index.js');
    expect(over[1]).toContain('CSS inicial');
    expect(budgetSummary(load, { jsBytes: 3200, cssBytes: 600 })).toContain('50 % del tope');
  });

  it('sin entrada no hay carga inicial', () => {
    expect(initialLoad(files.filter((f) => !f.isEntry)).jsBytes).toBe(0);
  });

  it('el tope acordado deja poco margen (≤ 10 % sobre lo medido el 2026-12-27)', () => {
    expect(INITIAL_BUDGET.jsBytes).toBeLessThanOrEqual(Math.round(1_687_033 * 1.1));
    expect(INITIAL_BUDGET.cssBytes).toBeLessThanOrEqual(Math.round(126_003 * 1.1));
  });
});
