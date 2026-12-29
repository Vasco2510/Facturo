// Accesibilidad automática (bloque 198): axe-core revisa cada pantalla del recorrido.
// Los problemas de hoy quedan en una línea base por proyecto (e2e/axe-base/<proyecto>.json); la prueba falla con
// cualquier problema NUEVO (una regla que antes no fallaba en esa pantalla). Al arreglar algo, la base se achica con
// `AXE_ACTUALIZAR=1 npm run e2e` (y se revisa el cambio en el commit: la base nunca debe crecer sin motivo).
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export type AxeFindings = Record<string, { impact: string; nodes: number; help: string }>;

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Revisa la pantalla abierta; la clave de cada hallazgo es «pantalla › regla». */
export async function axeScreen(page: Page, screen: string, into: AxeFindings): Promise<void> {
  // Bloque 213: esperar que terminen las transiciones (menú que se cierra, cambio de tema): a mitad de un fundido axe
  // mide colores intermedios y da falsos «color-contrast» (pasó en Respaldo, celular oscuro). Tope 2 s.
  await page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
    new Promise((done) => setTimeout(done, 2000)),
  ]));
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  for (const v of r.violations) {
    into[`${screen} › ${v.id}`] = { impact: v.impact ?? 'desconocido', nodes: v.nodes.length, help: v.help };
    // `AXE_DETALLE=1`: qué elementos fallan (para arreglar un hallazgo nuevo).
    if (process.env.AXE_DETALLE) for (const n of v.nodes) console.log(`[axe] ${screen} › ${v.id}: ${n.target.join(' ')} — ${n.failureSummary ?? ''}`);
  }
}

const baseFile = (project: string) => `e2e/axe-base/${project}.json`;

export function readAxeBase(project: string): AxeFindings {
  const f = baseFile(project);
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as AxeFindings) : {};
}

export function writeAxeBase(project: string, findings: AxeFindings): void {
  mkdirSync('e2e/axe-base', { recursive: true });
  const sorted = Object.fromEntries(Object.entries(findings).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(baseFile(project), JSON.stringify(sorted, null, 2) + '\n');
}

/** Lo que falla ahora y no estaba en la base. */
export function newFindings(base: AxeFindings, now: AxeFindings): string[] {
  return Object.keys(now).filter((k) => !(k in base)).map((k) => `${k} (${now[k].impact}, ${now[k].nodes}): ${now[k].help}`);
}
