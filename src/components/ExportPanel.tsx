import { useState } from 'react';
import { localDayKey } from '../domain/closing';
import { movementsToCsv, salesToCsv } from '../domain/csv';
import { repo } from '../data';
import { downloadText } from '../export/download';

/** Exportar ventas y kardex a CSV (abre en Excel) por rango de días. */
export function ExportPanel() {
  const today = localDayKey(new Date().toISOString());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: 'ventas' | 'kardex') {
    setError(null);
    if (from > to) return setError('La fecha "desde" es posterior a "hasta"');
    const sales = await repo.listSales(1_000_000);
    const csv =
      kind === 'ventas'
        ? salesToCsv(sales, from, to)
        : movementsToCsv(await repo.listMovements(undefined, 10_000_000), await repo.listProducts(), sales, from, to);
    downloadText(`${kind}_${from}_${to}.csv`, csv);
  }

  return (
    <details className="card">
      <summary>Exportar a Excel (CSV)</summary>
      <div className="row wrap">
        <label className="field">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row end wrap">
        <button type="button" onClick={() => run('ventas')}>Descargar ventas</button>
        <button type="button" onClick={() => run('kardex')}>Descargar kardex</button>
      </div>
    </details>
  );
}
