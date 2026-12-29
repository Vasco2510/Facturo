import { useMemo, useState } from 'react';
import { isXlsxName, parseProductCsv, parseProductXlsx, type ImportRow } from '../../domain/csvImport';
import {
  IMPORT_FIELD_LABEL,
  IMPORT_STATUS_LABEL,
  IMPORT_STOCK_MODE_HELP,
  IMPORT_STOCK_MODE_LABEL,
  importPlanProblem,
  planImport,
  type ImportStatus,
  type ImportStockMode,
} from '../../domain/importPlan';
import { productsAccess } from '../../domain/access';
import { TEMPLATE_COLUMNS, TEMPLATE_CSV_NAME, TEMPLATE_NOTE, TEMPLATE_XLSX_NAME, XLSX_MIME, templateCsv, templateXlsx } from '../../domain/importTemplate';
import type { Product } from '../../domain/types';
import { repo } from '../../data';
import { downloadBytes, downloadText } from '../../export/download';
import { useSubject } from '../../session/SessionContext';

const STATUS_ORDER: ImportStatus[] = ['error', 'nuevo', 'cambia', 'igual'];

/**
 * Importar desde Excel (.xlsx, bloque 115) o CSV (bloque 114), con plantilla para descargar en los dos (bloque 116): crea los productos nuevos y actualiza los que ya existen (por
 * código). Vista previa con nuevo / cambia / igual / error antes de guardar; se aplica todo o nada.
 */
export function ImportProducts({ products, user, onDone }: { products: Product[]; user: string; onDone: (summary: string) => void }) {
  const access = productsAccess(useSubject());
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [mode, setMode] = useState<ImportStockMode>('conteo');
  const [show, setShow] = useState<ImportStatus | 'todas'>('todas');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plan = useMemo(() => (rows ? planImport(rows, products, mode, access) : null), [rows, products, mode, access.prices, access.stock, access.receive]);

  async function load(file: File) {
    setError(null);
    setRows(null);
    setShow('todas');
    if (file.size > 5_000_000) return setError('El archivo es muy grande (máx. 5 MB).');
    const r = isXlsxName(file.name) ? await parseProductXlsx(await file.arrayBuffer()) : parseProductCsv(await file.text());
    if ('error' in r) return setError(r.error);
    setRows(r.rows);
  }

  const problem = plan ? importPlanProblem(plan) : null;
  const hasStockChanges = plan?.lines.some((l) => l.changes.some((c) => c.field === 'stock')) ?? false;

  async function run() {
    if (!rows || !plan || problem) return;
    const n = plan.counts;
    if (!confirm(`¿Crear ${n.nuevo} y actualizar ${n.cambia} productos?${hasStockChanges ? ` El stock se toma como «${IMPORT_STOCK_MODE_LABEL[mode].toLowerCase()}».` : ''}`)) return;
    setBusy(true);
    setError(null);
    try {
      const done = await repo.applyImport({ rows, mode, access, user });
      setRows(null);
      onDone(`Listo: ${done.counts.nuevo} creados y ${done.counts.cambia} actualizados.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const visible = plan ? plan.lines.filter((l) => show === 'todas' || l.status === show) : [];

  return (
    <details className="card" open>
      <summary>Importar productos desde Excel (.xlsx o CSV)</summary>
      <p className="muted">
        Crea los productos nuevos y actualiza los que ya existen (por código). Columnas: <code>codigo</code> y las que quieras
        cambiar: <code>nombre;precio;stock;categoria;costo;minimo</code>. Una celda vacía no cambia nada. Del Excel se lee la primera hoja.
      </p>
      <fieldset className="row wrap">
        <legend>La columna stock de un producto que ya existe es…</legend>
        {(['conteo', 'llegada'] as const).map((m) => (
          <label key={m} title={IMPORT_STOCK_MODE_HELP[m]}>
            <input type="radio" name="import-stock-mode" checked={mode === m} onChange={() => setMode(m)} /> {IMPORT_STOCK_MODE_LABEL[m]}
          </label>
        ))}
      </fieldset>
      <p className="muted">{IMPORT_STOCK_MODE_HELP[mode]} En un producto nuevo es su stock inicial.</p>
      <div className="row wrap">
        <button type="button" onClick={() => downloadBytes(TEMPLATE_XLSX_NAME, templateXlsx(), XLSX_MIME)}>Descargar plantilla (Excel)</button>
        <button type="button" onClick={() => downloadText(TEMPLATE_CSV_NAME, templateCsv())}>Descargar plantilla (CSV)</button>
        <label className="button-like">
          Elegir archivo (.xlsx o .csv)…
          <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
        </label>
      </div>
      <details>
        <summary>¿Qué va en cada columna?</summary>
        <dl className="template-help">
          {TEMPLATE_COLUMNS.map((c) => (
            <div key={c.key}>
              <dt><code>{c.key}</code> <span className="muted">(ej.: {c.example})</span></dt>
              <dd>{c.help}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">{TEMPLATE_NOTE}</p>
      </details>
      {error && <p className="error">{error}</p>}
      {plan && (
        <>
          <div className="row wrap">
            <button type="button" className={show === 'todas' ? 'primary' : ''} onClick={() => setShow('todas')}>Todas ({plan.lines.length})</button>
            {STATUS_ORDER.map((st) => (
              <button key={st} type="button" className={show === st ? 'primary' : ''} disabled={!plan.counts[st]} onClick={() => setShow(st)}>
                {IMPORT_STATUS_LABEL[st]} ({plan.counts[st]})
              </button>
            ))}
          </div>
          {problem && <p className={plan.counts.error ? 'error' : 'muted'}>{problem}</p>}
          <div className="scroll">
            <table>
              <thead>
                <tr><th>Fila</th><th>Código</th><th>Nombre</th><th>Estado</th><th>Qué pasa</th></tr>
              </thead>
              <tbody>
                {visible.slice(0, 300).map((l) => (
                  <tr key={l.line} className={l.status === 'error' ? 'warn' : ''}>
                    <td>{l.line}</td>
                    <td>{l.barcode}</td>
                    <td>{l.name}</td>
                    <td>{IMPORT_STATUS_LABEL[l.status]}</td>
                    <td>
                      {l.status === 'error' ? l.errors.join(', ')
                        : l.status === 'nuevo' ? `Se crea${l.create?.stock ? ` con stock ${l.create.stock}` : ''}`
                        : l.status === 'igual' ? 'Sin cambios'
                        : l.changes.map((c) => `${IMPORT_FIELD_LABEL[c.field]}: ${c.before} → ${c.after}`).join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visible.length > 300 && <p className="muted">Se muestran las primeras 300 filas.</p>}
          </div>
          <div className="row end">
            <button type="button" onClick={() => setRows(null)} disabled={busy}>Descartar</button>
            <button type="button" className="primary" disabled={!plan.canApply || busy} onClick={run}>
              {busy ? 'Importando…' : `Crear ${plan.counts.nuevo} y actualizar ${plan.counts.cambia}`}
            </button>
          </div>
        </>
      )}
    </details>
  );
}
