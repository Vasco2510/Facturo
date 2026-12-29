import { describe, expect, it } from 'vitest';
import { invoiceFromAi, unitCosts } from '../domain/invoiceCosts';

/**
 * Calibración con facturas reales (bloque 250). Las fotos, lo que leyó la IA (`<factura>.ai.json`) y lo transcrito a
 * mano (`costos-esperados.json`) viven en `.cache/facturas/`, que nunca va al repo (traen datos del dueño): en otra PC o
 * en CI esta prueba se salta sola. Mide cuántas líneas dan las mismas unidades y el mismo costo (±3 %) que a mano.
 * Leer las fotos: `node --experimental-strip-types <scratchpad>/vision-all.mts` con GROQ_API_KEY (ver PROGRESS).
 */

const nodeFs = 'node:fs';
const DIR = new URL('../../.cache/facturas/', import.meta.url);
type Fs = { existsSync(f: URL): boolean; readFileSync(f: URL, e: string): string };
interface Expected {
  factura: string;
  contiene: string;
  unidades: number;
  costo: number;
  /** No se ve en la foto si el importe trae IGV: no cuenta para la nota. */
  incierto?: boolean;
}
/** Mínimo de aciertos aceptado; sube cuando la lectura mejore (medido el 2026-12-25). */
const ENV = (globalThis as { process?: { env?: Record<string, string> } }).process?.env ?? {};
const MIN_HIT_RATE = Number(ENV.FACTURAS_MINIMO ?? 0);
/** Qué lectura comparar: `<factura>.<sufijo>.json` (bloque 257: `fw-hy4` = Fireworks Hy4 Flash, etc.). */
const SUFFIX = /^[a-z0-9-]+$/.test(ENV.FACTURAS_LECTOR ?? '') ? ENV.FACTURAS_LECTOR! : 'ai';

const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

const fs: Fs = await import(/* @vite-ignore */ nodeFs);
const ready = fs.existsSync(new URL('costos-esperados.json', DIR));

describe.skipIf(!ready)('facturas reales (solo en la PC del dueño)', () => {
  it('compara lo leído por la IA con lo transcrito a mano', () => {
    const expected = (JSON.parse(fs.readFileSync(new URL('costos-esperados.json', DIR), 'utf8')) as { lineas: Expected[] }).lineas;
    const rows: string[] = [];
    let hits = 0;
    let read = 0;
    for (const e of expected.filter((x) => !x.incierto)) {
      const file = new URL(`${e.factura}.${SUFFIX}.json`, DIR);
      if (!fs.existsSync(file)) {
        rows.push(`  sin leer   ${e.factura} · ${e.contiene}`);
        continue;
      }
      read++;
      const inv = invoiceFromAi(JSON.parse(fs.readFileSync(file, 'utf8')), 'IA');
      const r = inv ? unitCosts(inv, []) : null;
      const line = r?.lines.find((l) => fold(l.description).includes(fold(e.contiene)));
      const ok = !!line && Math.abs(line.totalUnits - e.unidades) < 0.01 && line.unitCostExact != null && Math.abs(line.unitCostExact - e.costo) <= e.costo * 0.03;
      if (ok) hits++;
      rows.push(`  ${ok ? 'bien' : 'MAL '}       ${e.factura} · ${e.contiene}: esperado ${e.unidades} und a ${e.costo} · salió ${line ? `${line.totalUnits} und a ${line.unitCostExact} (${line.description}; ${line.warnings.join(' | ')})` : 'sin la línea'}`);
    }
    console.log(`Facturas reales (${SUFFIX}): ${hits}/${read} líneas bien (de ${expected.length} transcritas)\n${rows.join('\n')}`);
    expect(read === 0 ? 1 : hits / read).toBeGreaterThanOrEqual(MIN_HIT_RATE);
  });
});
