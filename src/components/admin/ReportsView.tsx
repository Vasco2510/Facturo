import { changeText, periodComparison, previousPeriod } from '../../domain/compare';
import { useEffect, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { salesByDate, salesByDateToCsv, type SalesByDate } from '../../domain/salesByDate';
import { supplierSales, supplierSalesToCsv, type SupplierSalesRow } from '../../domain/supplierSales';
import { reportToCsv, salesReport, type SalesReport } from '../../domain/reports';
import { abcAnalysis, abcToCsv, ABC_LIMITS } from '../../domain/abc';
import { cashierReport, cashierReportToCsv, type CashierReport } from '../../domain/cashierReport';
import { pairsToCsv, productPairs, type PairsReport } from '../../domain/pairs';
import { heatmap, type Heatmap } from '../../domain/heatmap';
import { goalHistory, type GoalHistory } from '../../domain/goalHistory';
import { useSettings } from '../../settings/SettingsContext';
import { weekdayReport, type WeekdayRow } from '../../domain/weekday';
import { repo } from '../../data';
import { downloadText } from '../../export/download';
import { AccountingReport } from './AccountingReport';
import { InventoryReport } from './InventoryReport';
import { ReasonsReport } from './ReasonsReport';
import { ShiftsReport } from './ShiftsReport';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3));

/** Admin › Reportes: ventas (qué se vende, cuánto deja, a qué hora), resumen mensual para el contador e inventario valorizado. */
export function ReportsView() {
  const [mode, setMode] = useState<'ventas' | 'contador' | 'inventario' | 'motivos' | 'turnos'>('ventas');
  return (
    <>
      <nav className="tabs small">
        <button className={mode === 'ventas' ? 'selected' : ''} onClick={() => setMode('ventas')}>Ventas</button>
        <button className={mode === 'contador' ? 'selected' : ''} onClick={() => setMode('contador')}>Para el contador</button>
        <button className={mode === 'inventario' ? 'selected' : ''} onClick={() => setMode('inventario')}>Inventario</button>
        <button className={mode === 'motivos' ? 'selected' : ''} onClick={() => setMode('motivos')}>Devoluciones</button>
        <button className={mode === 'turnos' ? 'selected' : ''} onClick={() => setMode('turnos')}>Turnos</button>
      </nav>
      {mode === 'ventas' && <SalesReportView />}
      {mode === 'contador' && <AccountingReport />}
      {mode === 'inventario' && <InventoryReport />}
      {mode === 'motivos' && <ReasonsReport />}
      {mode === 'turnos' && <ShiftsReport />}
    </>
  );
}

function SalesReportView() {
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => daysAgo(0));
  const [report, setReport] = useState<SalesReport | null>(null);
  const [prev, setPrev] = useState<SalesReport | null>(null);
  const [cashiers, setCashiers] = useState<CashierReport | null>(null);
  const [weekdays, setWeekdays] = useState<WeekdayRow[] | null>(null);
  const [pairs, setPairs] = useState<PairsReport | null>(null);
  const [heat, setHeat] = useState<Heatmap | null>(null);
  const [goal, setGoal] = useState<GoalHistory | null>(null);
  const [bySupplier, setBySupplier] = useState<SupplierSalesRow[] | null>(null);
  const [byDate, setByDate] = useState<SalesByDate | null>(null);
  const { settings } = useSettings();
  const [view, setView] = useState<'producto' | 'categoria' | 'hora' | 'dia' | 'abc' | 'cajero' | 'juntos' | 'calor' | 'meta' | 'proveedor' | 'fecha'>('producto');

  useEffect(() => {
    if (from > to) return;
    let alive = true;
    Promise.all([repo.listSales(1_000_000), repo.listProducts(), repo.listSuppliers()]).then(([sales, products, suppliers]) => {
      if (!alive) return;
      const r = salesReport(sales, products, from, to);
      setReport(r);
      setBySupplier(supplierSales(r.byProduct, products, suppliers));
      setByDate(salesByDate(sales, products, from, to));
      setCashiers(cashierReport(sales, from, to));
      setWeekdays(weekdayReport(sales, from, to));
      setPairs(productPairs(sales, from, to));
      setHeat(heatmap(sales, from, to));
      setGoal(goalHistory(sales, from, to, settings.dailyGoalCents));
      const p = previousPeriod(from, to);
      setPrev(salesReport(sales, products, p.from, p.to));
    });
    return () => {
      alive = false;
    };
  }, [from, to, settings.dailyGoalCents]);

  const maxHour = report ? Math.max(1, ...report.byHour.map((h) => h.netCents)) : 1;

  return (
    <section className="reports">
      <div className="row wrap">
        <label className="field">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" onClick={() => { setFrom(daysAgo(0)); setTo(daysAgo(0)); }}>Hoy</button>
        <button type="button" onClick={() => { setFrom(daysAgo(6)); setTo(daysAgo(0)); }}>7 días</button>
        <button type="button" onClick={() => { setFrom(daysAgo(29)); setTo(daysAgo(0)); }}>30 días</button>
      </div>
      {from > to && <p className="error">La fecha "desde" es posterior a "hasta".</p>}
      {report && from <= to && (
        <>
          <div className="stats">
            <div className="card"><small>Ventas</small><strong>{report.salesCount}</strong></div>
            <div className="card"><small>Monto neto</small><strong>{formatPEN(report.netCents)}</strong></div>
            <div className="card"><small>Descuentos</small><strong>{formatPEN(report.discountCents)}</strong></div>
            <div className="card"><small>Devuelto</small><strong>{formatPEN(report.refundsCents)}</strong></div>
            <div className="card">
              <small>Ganancia</small>
              <strong>{report.margin.pct == null ? '—' : formatPEN(report.margin.marginCents)}</strong>
              {report.margin.pct != null && <small className="muted">{report.margin.pct}% de {formatPEN(report.margin.netWithCostCents)}</small>}
            </div>
          </div>
          {prev && <PeriodCompare report={report} prev={prev} />}
          {report.margin.withoutCost > 0 && (
            <p className="muted">
              {report.margin.withoutCost === 1 ? '1 producto vendido no tiene costo' : `${report.margin.withoutCost} productos vendidos no tienen costo`} ({formatPEN(report.margin.withoutCostNetCents)} de venta): no entran en la ganancia. Cárgalo en Admin › Productos.
            </p>
          )}
          <div className="row wrap">
            <nav className="tabs small">
              <button className={view === 'producto' ? 'selected' : ''} onClick={() => setView('producto')}>Por producto</button>
              <button className={view === 'categoria' ? 'selected' : ''} onClick={() => setView('categoria')}>Por categoría</button>
              <button className={view === 'proveedor' ? 'selected' : ''} onClick={() => setView('proveedor')}>Por proveedor</button>
              <button className={view === 'fecha' ? 'selected' : ''} onClick={() => setView('fecha')}>Por fecha</button>
              <button className={view === 'hora' ? 'selected' : ''} onClick={() => setView('hora')}>Por hora</button>
              <button className={view === 'dia' ? 'selected' : ''} onClick={() => setView('dia')}>Por día de la semana</button>
              <button className={view === 'calor' ? 'selected' : ''} onClick={() => setView('calor')}>Día y hora</button>
              <button className={view === 'meta' ? 'selected' : ''} onClick={() => setView('meta')}>Meta diaria</button>
              <button className={view === 'abc' ? 'selected' : ''} onClick={() => setView('abc')}>Más importantes (ABC)</button>
              <button className={view === 'cajero' ? 'selected' : ''} onClick={() => setView('cajero')}>Por cajero</button>
              <button className={view === 'juntos' ? 'selected' : ''} onClick={() => setView('juntos')}>Se venden juntos</button>
            </nav>
            <button
              type="button"
              disabled={view === 'dia' || view === 'calor' || view === 'meta' || (view === 'fecha' ? !byDate?.rows.length : view === 'cajero' ? !cashiers?.rows.length : view === 'juntos' ? !pairs?.rows.length : !report.byProduct.length)}
              onClick={() =>
                view === 'cajero' && cashiers
                  ? downloadText(`cajeros_${from}_${to}.csv`, cashierReportToCsv(cashiers))
                  : view === 'juntos' && pairs
                    ? downloadText(`juntos_${from}_${to}.csv`, pairsToCsv(pairs))
                  : view === 'fecha' && byDate
                    ? downloadText(`ventas_por_fecha_${from}_${to}.csv`, salesByDateToCsv(byDate))
                  : view === 'proveedor' && bySupplier
                    ? downloadText(`proveedores_${from}_${to}.csv`, supplierSalesToCsv(bySupplier))
                  : view === 'abc'
                    ? downloadText(`abc_${from}_${to}.csv`, abcToCsv(abcAnalysis(report.byProduct).rows))
                    : downloadText(`reporte_${from}_${to}.csv`, reportToCsv(report))
              }
            >
              Exportar CSV
            </button>
          </div>
          {report.salesCount === 0 && <p className="muted">No hay ventas en esas fechas.</p>}
          {view === 'producto' && report.byProduct.length > 0 && (
            <div className="scroll">
              <table>
                <thead><tr><th>Producto</th><th>Cant.</th><th>Neto</th><th>Ganancia</th></tr></thead>
                <tbody>
                  {report.byProduct.map((p, i) => (
                    <tr key={p.productId}>
                      <td>{i < 10 && <span className="badge">#{i + 1}</span>} {p.name}<small className="muted"> · {p.category}</small></td>
                      <td>{qty(p.quantity)}</td>
                      <td>{formatPEN(p.netCents)}</td>
                      <td>
                        {p.marginCents == null ? <small className="muted">sin costo</small> : formatPEN(p.marginCents)}
                        {p.marginPct != null && <small className="muted"> · {p.marginPct}%</small>}
                        {p.usesCurrentCost && <small className="muted" title="Algunas ventas son de antes de guardar el costo en cada venta"> · costo actual</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {view === 'categoria' && report.byCategory.length > 0 && (
            <table>
              <thead><tr><th>Categoría</th><th>Cant.</th><th>Neto</th><th>Ganancia</th></tr></thead>
              <tbody>
                {report.byCategory.map((c) => (
                  <tr key={c.category}>
                    <td>{c.category}</td>
                    <td>{qty(c.quantity)}</td>
                    <td>{formatPEN(c.netCents)}</td>
                    <td>
                      {c.marginCents == null ? <small className="muted">sin costo</small> : formatPEN(c.marginCents)}
                      {c.marginCents != null && c.withoutCost > 0 && <small className="muted"> ({c.withoutCost} sin costo)</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view === 'proveedor' && bySupplier && bySupplier.length > 0 && (
            <table>
              <thead><tr><th>Proveedor</th><th>Cant.</th><th>Neto</th><th>Ganancia</th></tr></thead>
              <tbody>
                {bySupplier.map((r) => (
                  <tr key={r.supplierId ?? ''}>
                    <td>{r.supplier}<small className="muted"> · {r.products === 1 ? '1 producto' : `${r.products} productos`} · {r.sharePct}%</small></td>
                    <td>{qty(r.quantity)}</td>
                    <td>{formatPEN(r.netCents)}</td>
                    <td>
                      {r.marginCents == null ? <small className="muted">sin costo</small> : formatPEN(r.marginCents)}
                      {r.marginCents != null && r.withoutCost > 0 && <small className="muted"> ({r.withoutCost} sin costo)</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view === 'fecha' && byDate && <DateView data={byDate} />}
          {view === 'abc' && report.byProduct.length > 0 && <AbcView report={report} />}
          {view === 'cajero' && cashiers && cashiers.rows.length > 0 && <CashierView report={cashiers} />}
          {view === 'dia' && weekdays && report.salesCount > 0 && <WeekdayView rows={weekdays} />}
          {view === 'meta' && (goal ? <GoalHistoryView history={goal} /> : <p className="muted">No hay meta diaria. Se pone en Admin › Configuración.</p>)}
          {view === 'calor' && heat && report.salesCount > 0 && <HeatmapView map={heat} />}
          {view === 'juntos' && pairs && report.salesCount > 0 && <PairsView report={pairs} />}
          {view === 'hora' && report.salesCount > 0 && (
            <ul className="hours">
              {report.byHour.filter((h) => h.count > 0).map((h) => (
                <li key={h.hour}>
                  <span>{String(h.hour).padStart(2, '0')}:00</span>
                  <span className="bar" style={{ width: `${Math.round((h.netCents / maxHour) * 100)}%` }} />
                  <span>{h.count} · {formatPEN(h.netCents)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            El monto neto ya resta descuentos y devoluciones; las ventas anuladas no cuentan. La ganancia usa el costo que
            tenía cada producto al venderse (para ventas antiguas, el costo actual), con IGV, así que es una guía.
          </p>
        </>
      )}
    </section>
  );
}

/** Productos más importantes (bloque 67): A llevan hasta el 80 % de la venta, B hasta el 95 %, C el resto. */
function AbcView({ report }: { report: SalesReport }) {
  const { rows, summary } = abcAnalysis(report.byProduct);
  const [cls, setCls] = useState<'A' | 'B' | 'C' | ''>('');
  const list = cls ? rows.filter((r) => r.cls === cls) : rows;
  return (
    <>
      <div className="stats">
        {summary.map((s) => (
          <button key={s.cls} type="button" className={`card${cls === s.cls ? ' selected' : ''}`} onClick={() => setCls(cls === s.cls ? '' : s.cls)}>
            <small>Clase {s.cls}</small>
            <strong>{s.count} producto{s.count === 1 ? '' : 's'}</strong>
            <small className="muted">{s.netPct}% de la venta · {s.productsPct}% de los productos</small>
            <small className="muted">Ganancia {formatPEN(s.marginCents)}{s.withoutCost ? ` (${s.withoutCost} sin costo)` : ''}</small>
          </button>
        ))}
      </div>
      <p className="muted">
        A: los que juntan hasta el {ABC_LIMITS.A}% de lo vendido; cuida que nunca falten. B: hasta el {ABC_LIMITS.B}%. C: el resto; revisa si conviene
        seguir teniéndolos. Toca una clase para filtrar.
      </p>
      <div className="scroll">
        <table>
          <thead><tr><th>Clase</th><th>Producto</th><th>Neto</th><th>%</th><th>Acumulado</th><th>Ganancia</th></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.productId}>
                <td><span className="badge">{r.cls}</span></td>
                <td>{r.name}<small className="muted"> · {r.category}</small></td>
                <td>{formatPEN(r.netCents)}</td>
                <td>{r.sharePct}%</td>
                <td>{r.cumulativePct}%</td>
                <td>{r.marginCents == null ? <small className="muted">sin costo</small> : formatPEN(r.marginCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Comparación con el período anterior del mismo largo (bloque 71). */
function PeriodCompare({ report, prev }: { report: SalesReport; prev: SalesReport }) {
  const rows = periodComparison(report, prev);
  const fmt = (v: number | null, money: boolean) => (v == null ? '—' : money ? formatPEN(v) : String(v));
  return (
    <p className="muted">
      Contra {prev.from === prev.to ? `el ${prev.from}` : `${prev.from} a ${prev.to}`}:{' '}
      {rows.map((r, i) => (
        <span key={r.key} title={`Antes: ${fmt(r.previous, r.money)} · ahora: ${fmt(r.current, r.money)}`}>
          {i > 0 && ' · '}
          {r.label} <strong className={r.changePct == null || r.changePct === 0 ? '' : r.changePct > 0 ? 'ok' : 'error'}>{changeText(r.changePct)}</strong>
        </span>
      ))}
    </p>
  );
}

/** Ventas por cajero (bloque 77). */
function CashierView({ report }: { report: CashierReport }) {
  const money = (c: number | null) => (c == null ? '—' : formatPEN(c));
  return (
    <>
      <div className="scroll">
        <table>
          <thead><tr><th>Cajero</th><th>Ventas</th><th>Neto</th><th>Ticket prom.</th><th>Descuentos</th><th>Anuladas</th><th>Devoluciones</th></tr></thead>
          <tbody>
            {[...report.rows, report.total].map((c, i) => (
              <tr key={c.cashier + i} className={i === report.rows.length ? 'total' : ''}>
                <td>{i === report.rows.length ? <strong>Total</strong> : c.cashier}</td>
                <td>{c.salesCount}</td>
                <td>{formatPEN(c.netCents)}</td>
                <td>{money(c.averageTicketCents)}</td>
                <td>{formatPEN(c.discountCents)}</td>
                <td>{c.voidedCount ? `${c.voidedCount} · ${formatPEN(c.voidedCents)}` : '0'}</td>
                <td>{c.returnsCount ? `${c.returnsCount} · ${formatPEN(c.refundsCents)}` : '0'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        Las anuladas cuentan para quien cobró la venta. Las devoluciones cuentan para quien las registró en esas fechas, aunque la venta sea
        de otro día o de otro cajero.
      </p>
    </>
  );
}

/** Ventas por día de la semana (bloque 82). */
function WeekdayView({ rows }: { rows: WeekdayRow[] }) {
  const max = Math.max(1, ...rows.map((r) => r.perDayCents ?? 0));
  const best = rows.find((r) => r.best);
  return (
    <>
      {best && <p>El mejor día es el <strong>{best.label.toLowerCase()}</strong>: {formatPEN(best.perDayCents!)} por día en promedio.</p>}
      <ul className="hours weekdays">
        {rows.map((r) => (
          <li key={r.weekday} className={r.best ? 'best' : ''}>
            <span>{r.label}</span>
            <span className="bar" style={{ width: `${Math.round(((r.perDayCents ?? 0) / max) * 100)}%` }} />
            <span>
              {r.salesCount} venta{r.salesCount === 1 ? '' : 's'} · {formatPEN(r.netCents)}
              {r.averageTicketCents != null && <small className="muted"> · ticket {formatPEN(r.averageTicketCents)}</small>}
              {r.days > 1 && r.perDayCents != null && <small className="muted"> · {formatPEN(r.perDayCents)} por día ({r.days} días)</small>}
              {r.days === 0 && <small className="muted"> · no hay en el período</small>}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function PairsView({ report }: { report: PairsReport }) {
  if (!report.rows.length)
    return <p className="muted">Todavía no hay productos que se repitan juntos en 2 o más tickets ({report.multiTickets} de {report.tickets} tickets llevan más de un producto).</p>;
  return (
    <>
      <p className="muted">
        De {report.tickets} tickets, {report.multiTickets} llevan más de un producto. Estos pares salen juntos más seguido: sirven para ubicarlos cerca o armar un combo.
      </p>
      <table>
        <thead><tr><th>Productos</th><th>Tickets</th><th>% de tickets</th></tr></thead>
        <tbody>
          {report.rows.map((r) => (
            <tr key={r.a.productId + r.b.productId}>
              <td>{r.a.name} + {r.b.name}</td>
              <td>{r.count}</td>
              <td>{r.pct}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function HeatmapView({ map }: { map: Heatmap }) {
  const h2 = (h: number) => String(h).padStart(2, '0');
  return (
    <>
      {map.peak && (
        <p>
          La casilla con más venta es el <strong>{map.peak.label.toLowerCase()} de {h2(map.peak.hour)}:00 a {h2(map.peak.hour + 1)}:00</strong>: {formatPEN(map.peak.netCents)} en el período.
          Sirve para decidir cuándo reforzar la caja.
        </p>
      )}
      <div className="scroll">
        <table className="heatmap">
          <thead>
            <tr><th /> {map.hours.map((h) => <th key={h}>{h2(h)}</th>)}</tr>
          </thead>
          <tbody>
            {map.rows.map((r) => (
              <tr key={r.weekday}>
                <th>{r.label.slice(0, 3)}</th>
                {r.cells.map((c) => (
                  <td key={c.hour} className={`heat-${c.level}`} title={`${r.label} ${h2(c.hour)}:00 · ${c.count} venta${c.count === 1 ? '' : 's'} · ${formatPEN(c.netCents)}`}>
                    {c.count > 0 ? c.count : ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Cada casilla muestra cuántas ventas hubo; el color, cuánto se vendió. Pasa el dedo o el mouse para ver el monto.</p>
    </>
  );
}

function GoalHistoryView({ history }: { history: GoalHistory }) {
  const total = history.days.length;
  return (
    <>
      <p>
        <strong>{history.reachedCount} de {total} día{total === 1 ? '' : 's'}</strong> llegaron a la meta de {formatPEN(history.goalCents)}.
        {history.bestStreak > 1 && <> Mejor racha: {history.bestStreak} días seguidos.</>}
        {history.currentStreak > 0 && <> Racha actual: {history.currentStreak} día{history.currentStreak === 1 ? '' : 's'}.</>}
      </p>
      <ul className="hours goal-days">
        {history.days.map((d) => (
          <li key={d.day} className={d.reached ? 'best' : ''}>
            <span>{new Date(`${d.day}T12:00:00`).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
            <span className="bar" style={{ width: `${Math.min(100, d.pct)}%` }} />
            <span>
              {formatPEN(d.netCents)} <small className="muted">· {d.pct}%{d.reached ? ' ✓' : ''}</small>
            </span>
          </li>
        ))}
      </ul>
      <p className="muted">Se compara con la meta de hoy; si la cambiaste, los días anteriores se miden con la nueva.</p>
    </>
  );
}

function DateView({ data }: { data: SalesByDate }) {
  const cell = (r: SalesByDate['total']) => (
    <>
      <td>{r.tickets}</td>
      <td>{formatPEN(r.netCents)}</td>
      <td>{r.avgCents == null ? '—' : formatPEN(r.avgCents)}</td>
      <td>{r.itemsPerTicket == null ? '—' : r.itemsPerTicket}</td>
      <td>{r.marginCents == null ? <small className="muted">sin costo</small> : formatPEN(r.marginCents)}</td>
    </>
  );
  return (
    <div className="scroll">
      {data.truncated && <p className="muted">Se muestran los primeros 366 días del período.</p>}
      <table>
        <thead><tr><th>Fecha</th><th>Tickets</th><th>Neto</th><th>Ticket prom.</th><th>Unid./ticket</th><th>Ganancia</th></tr></thead>
        <tbody>
          {[...data.rows].reverse().map((r) => (
            <tr key={r.day} className={r.tickets === 0 ? 'muted' : ''}><td>{r.day}</td>{cell(r)}</tr>
          ))}
        </tbody>
        <tfoot><tr><th>Total</th>{cell(data.total)}</tr></tfoot>
      </table>
    </div>
  );
}
