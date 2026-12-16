import { productCodes } from '../../domain/productCodes';
import { useState } from 'react';
import { BOM } from '../../domain/csv';
import { parseProductCsv, type ImportRow } from '../../domain/csvImport';
import { formatPEN } from '../../domain/money';
import type { Product } from '../../domain/types';
import { repo } from '../../data';
import { downloadText } from '../../export/download';

const TEMPLATE = BOM + 'codigo;nombre;precio;stock;categoria;costo;minimo\r\n7750000000001;Ejemplo arroz 1 kg;4.80;20;Abarrotes;3.90;5\r\n';

/** Alta masiva desde un CSV de Excel, con vista previa y errores por fila antes de guardar. */
export function ImportProducts({ products, user, onDone }: { products: Product[]; user: string; onDone: (n: number) => void }) {
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(file: File) {
    setError(null);
    setRows(null);
    if (file.size > 2_000_000) return setError('El archivo es muy grande (máx. 2 MB).');
    const r = parseProductCsv(await file.text(), new Set(products.flatMap((p) => productCodes(p))));
    if ('error' in r) return setError(r.error);
    setRows(r.rows);
  }

  const valid = rows?.filter((r) => r.errors.length === 0) ?? [];
  const bad = (rows?.length ?? 0) - valid.length;

  async function run() {
    if (!valid.length) return;
    if (!confirm(`¿Crear ${valid.length} productos?${bad ? ` Las ${bad} filas con errores se omiten.` : ''}`)) return;
    setBusy(true);
    try {
      await repo.importProducts(
        valid.map((r) => ({
          barcode: r.barcode, name: r.name, priceCents: r.priceCents!, stock: r.stock, unit: 'und' as const, active: true,
          ...(r.category ? { category: r.category } : {}), ...(r.costCents != null ? { costCents: r.costCents } : {}), ...(r.minStock != null ? { minStock: r.minStock } : {}),
        })),
        user,
      );
      setRows(null);
      onDone(valid.length);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="card">
      <summary>Importar productos desde Excel (CSV)</summary>
      <p className="muted">Columnas: <code>codigo;nombre;precio;stock</code> y, si quieres, <code>categoria;costo;minimo</code>. En Excel: Guardar como › CSV.</p>
      <div className="row wrap">
        <button type="button" onClick={() => downloadText('plantilla-productos.csv', TEMPLATE)}>Descargar plantilla</button>
        <label className="button-like">
          Elegir archivo CSV…
          <input type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {rows && (
        <>
          <p>
            {valid.length} listas para crear{bad ? <> · <span className="error">{bad} con errores (se omiten)</span></> : null}
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr><th>Fila</th><th>Código</th><th>Nombre</th><th>Precio</th><th>Stock</th><th>Revisión</th></tr>
              </thead>
              <tbody>
                {rows.slice(0, 300).map((r) => (
                  <tr key={r.line} className={r.errors.length ? 'warn' : ''}>
                    <td>{r.line}</td>
                    <td>{r.barcode}</td>
                    <td>{r.name}</td>
                    <td>{r.priceCents != null ? formatPEN(r.priceCents) : '—'}</td>
                    <td>{r.stock}</td>
                    <td>{r.errors.length ? r.errors.join(', ') : 'OK'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 300 && <p className="muted">Se muestran las primeras 300 filas.</p>}
          </div>
          <div className="row end">
            <button type="button" onClick={() => setRows(null)} disabled={busy}>Descartar</button>
            <button type="button" className="primary" disabled={!valid.length || busy} onClick={run}>{busy ? 'Importando…' : `Crear ${valid.length} productos`}</button>
          </div>
        </>
      )}
    </details>
  );
}
