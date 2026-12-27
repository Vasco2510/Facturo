// Bloque 214: presupuesto de tamaño de la carga inicial. Es lo que el navegador baja antes de mostrar la primera
// pantalla: el chunk de entrada, los chunks que importa de forma estática (en cadena) y su CSS. Los import() dinámicos
// (Supabase, Boleta, Yape, lector de cámara…) no cuentan: se bajan solo cuando hacen falta.
// El plugin `bundleBudget` de vite.config.ts lo mide en cada `npm run build` y el build FALLA si se pasa: subir el tope
// es una decisión explícita (cambiar INITIAL_BUDGET aquí, con el motivo en PROGRESS), nunca un efecto secundario.

/** Lo que importa de cada archivo del build (subconjunto del bundle de Rollup/Rolldown). */
export interface BuiltFile {
  fileName: string;
  kind: 'chunk' | 'asset';
  bytes: number;
  isEntry?: boolean;
  /** Imports estáticos (nombres de archivo de otros chunks). */
  imports?: readonly string[];
  /** CSS que el chunk carga (vite `viteMetadata.importedCss`). */
  css?: readonly string[];
}

export interface BundleBudget {
  jsBytes: number;
  cssBytes: number;
}

/**
 * Tope acordado (2026-12-27, bloque 214): medido JS 1 687 033 B y CSS 126 003 B sin comprimir, + ~5 % de margen.
 * Bytes sin comprimir: el número no depende del nivel de gzip/brotli del servidor y es igual en cada máquina.
 */
export const INITIAL_BUDGET: BundleBudget = { jsBytes: 1_770_000, cssBytes: 132_000 };

export interface InitialLoad {
  js: string[];
  css: string[];
  jsBytes: number;
  cssBytes: number;
}

/** Archivos de la carga inicial: entradas + imports estáticos transitivos + su CSS. */
export function initialLoad(files: readonly BuiltFile[]): InitialLoad {
  const byName = new Map(files.map((f) => [f.fileName, f]));
  const js = new Set<string>();
  const css = new Set<string>();
  const visit = (name: string) => {
    const f = byName.get(name);
    if (!f || f.kind !== 'chunk' || js.has(name)) return;
    js.add(name);
    for (const c of f.css ?? []) css.add(c);
    for (const i of f.imports ?? []) visit(i);
  };
  for (const f of files) if (f.kind === 'chunk' && f.isEntry) visit(f.fileName);
  const size = (names: Set<string>) => [...names].reduce((s, n) => s + (byName.get(n)?.bytes ?? 0), 0);
  return { js: [...js].sort(), css: [...css].sort(), jsBytes: size(js), cssBytes: size(css) };
}

const kb = (b: number) => `${(b / 1024).toFixed(1)} KB`;

/** Textos de lo que se pasa del tope (vacío = dentro del presupuesto). */
export function budgetProblems(load: InitialLoad, budget: BundleBudget = INITIAL_BUDGET): string[] {
  const out: string[] = [];
  if (load.jsBytes > budget.jsBytes) out.push(`JS inicial ${kb(load.jsBytes)} > tope ${kb(budget.jsBytes)} (${load.js.join(', ')})`);
  if (load.cssBytes > budget.cssBytes) out.push(`CSS inicial ${kb(load.cssBytes)} > tope ${kb(budget.cssBytes)} (${load.css.join(', ')})`);
  return out;
}

/** Una línea para la consola del build. */
export function budgetSummary(load: InitialLoad, budget: BundleBudget = INITIAL_BUDGET): string {
  const pct = (a: number, b: number) => `${Math.round((a / b) * 100)} %`;
  return `carga inicial: JS ${kb(load.jsBytes)} (${pct(load.jsBytes, budget.jsBytes)} del tope), CSS ${kb(load.cssBytes)} (${pct(load.cssBytes, budget.cssBytes)} del tope)`;
}
