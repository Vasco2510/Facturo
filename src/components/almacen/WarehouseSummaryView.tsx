import { useEffect, useState } from 'react';
import { repo } from '../../data';
import type { ModuleSection } from '../../domain/access';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { CONFIDENCE_LABEL } from '../../domain/projection';
import { SUMMARY_RUNOUT_DAYS, warehouseSummary, type WarehouseSummary } from '../../domain/warehouseSummary';
import type { AlmacenSummaryInput } from '../../domain/aiAdvice';
import { PageHeader, StatCard } from '../facturo';
import { WeeklyAdvice } from './WeeklyAdvice';

const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3));

/**
 * Almacén › Resumen (bloque 166): las cifras del almacén en una mirada, cada una con un botón a su pantalla de detalle
 * (solo si la persona la puede abrir). Cálculos en `domain/warehouseSummary.ts`.
 */
export function WarehouseSummaryView({ onGo, allowed }: { onGo?: (s: ModuleSection) => void; allowed: readonly ModuleSection[] }) {
  const [summary, setSummary] = useState<WarehouseSummary | null>(null);
  const [input, setInput] = useState<AlmacenSummaryInput | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([repo.listProducts(), repo.listSales(1_000_000), repo.listMovements(undefined, 1_000_000), repo.listSuppliers(), repo.listPromotions()])
      .then(([products, sales, movements, suppliers, promotions]) => {
        // listMovements trae lo más nuevo primero; los lotes se arman del más antiguo al más nuevo.
        if (!alive) return;
        const data: AlmacenSummaryInput = { products, sales, movements: [...movements].reverse(), suppliers, promotions, today: localDayKey(new Date().toISOString()) };
        setSummary(warehouseSummary(data));
        setInput(data);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <section>
      <PageHeader title="Resumen del almacén" description="Cuánto vale lo que tienes, qué se acaba, qué vence, qué sobra y cuánto conviene pedir esta semana." />
      {failed && <p className="error">No se pudieron leer los datos. Revisa la conexión y vuelve a entrar.</p>}
      {!failed && !summary && <p className="muted" role="status">Calculando…</p>}
      {summary && <WarehouseSummaryReport s={summary} onGo={onGo} allowed={allowed} />}
      {input && <WeeklyAdvice input={input} onGo={onGo} allowed={allowed} />}
    </section>
  );
}

/** Las cifras ya calculadas (separado para la prueba de humo). */
export function WarehouseSummaryReport({ s, onGo, allowed }: { s: WarehouseSummary; onGo?: (s: ModuleSection) => void; allowed: readonly ModuleSection[] }) {
  const go = (section: ModuleSection, label: string) =>
    onGo && allowed.includes(section) ? <button type="button" onClick={() => onGo(section)}>{label}</button> : null;
  return (
    <div className="warehouse-summary">
      <div className="stat-cards">
        <StatCard
          label="Valor del stock (a costo)"
          value={formatPEN(s.stock.atCostCents)}
          hint={`${formatPEN(s.stock.atPriceCents)} a precio de venta${s.stock.withoutCost ? ` · ${s.stock.withoutCost} sin costo` : ''}${s.stock.negative ? ` · ${s.stock.negative} con stock negativo` : ''}`}
        />
        <StatCard
          label={`Se acaba en ${SUMMARY_RUNOUT_DAYS} días`}
          value={s.runningOut.count}
          hint={s.runningOut.names.length ? s.runningOut.names.join(', ') : 'Nada se acaba esta semana'}
          tone={s.runningOut.count ? 'aviso' : undefined}
        />
        <StatCard
          label="Vencidos y por vencer"
          value={`${s.expiry.expired} · ${s.expiry.soon}`}
          hint={`${formatPEN(s.expiry.atRiskCents)} en riesgo (30 días)`}
          tone={s.expiry.expired ? 'aviso' : undefined}
        />
        <StatCard label="Sobrestock" value={s.overstock.count} hint={`${formatPEN(s.overstock.valueCents)} parados (más de 60 días o sin ventas)`} />
        <StatCard label="Pedido de la semana" value={formatPEN(s.order.costCents)} hint={`${s.order.lines} productos · ${s.order.suppliers} proveedores`} />
      </div>
      <div className="row wrap">
        {go('semana', 'Ver el pedido de la semana')}
        {go('inventario', 'Ver vencimientos')}
        {go('ofertas', 'Ver sobrestock y ofertas')}
        {go('estadisticas', 'Ver estadísticas')}
      </div>
      <h2>Lo más vendido (30 días)</h2>
      {s.top.length === 0 ? (
        <p className="muted">Todavía no hay ventas en los últimos 30 días.</p>
      ) : (
        <ol className="summary-top">
          {s.top.map((t) => (
            <li key={t.productId}><strong>{t.name}</strong> <small className="muted">{qty(t.quantity)} und. · {formatPEN(t.netCents)}</small></li>
          ))}
        </ol>
      )}
      <p className="muted">{CONFIDENCE_LABEL[s.confidence]} en lo que se proyecta (lo que se acaba y el pedido).</p>
    </div>
  );
}
