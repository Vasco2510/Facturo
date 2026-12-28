import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { localDayKey } from '../../domain/closing';
import { formatPEN, parsePEN } from '../../domain/money';
import { CONFIDENCE_LABEL, projectSales } from '../../domain/projection';
import type { Supplier } from '../../domain/suppliers';
import type { Product, Sale, StockMovement } from '../../domain/types';
import { MAX_COVER_DAYS } from '../../domain/velocity';
import {
  DEFAULT_ORDER_COVER_DAYS, DEFAULT_SAFETY_DAYS, RULE_LABEL, weeklyOrder, weeklyOrderCsv, weeklyOrderText, withEdits, type WeeklyLine,
} from '../../domain/weeklyOrder';
import { downloadText } from '../../export/download';
import { PageHeader, StatCard } from '../facturo';

interface Data { products: Product[]; suppliers: Supplier[]; movements: StockMovement[]; sales: Sale[]; business: string }

const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3));
const today = () => localDayKey(new Date().toISOString());

/**
 * Almacén › Pedido de la semana (bloque 164): cuánto pedir a cada proveedor según la venta proyectada, los días de
 * entrega, el stock de seguridad, las cajas, la vida útil, el stock máximo y un presupuesto opcional. Se puede corregir
 * cada cantidad y copiar el pedido para WhatsApp; no se envía solo. Reglas en `domain/weeklyOrder.ts`.
 */
export function WeeklyOrderView() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([repo.listProducts(), repo.listSuppliers(), repo.listMovements(undefined, 1_000_000), repo.listSales(1_000_000), repo.getSettings()])
      .then(([products, suppliers, movements, sales, settings]) => alive && setData({ products, suppliers, movements, sales, business: settings.businessName }))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <section>
      <PageHeader title="Pedido de la semana" description="Lo que conviene pedir a cada proveedor según lo que se va a vender, sin pasarse de la vida útil ni del presupuesto." />
      {failed && <p className="error">No se pudieron leer los datos. Revisa la conexión y vuelve a entrar.</p>}
      {!failed && !data && <p className="muted" role="status">Calculando…</p>}
      {data && <WeeklyOrderPlanner data={data} today={today()} />}
    </section>
  );
}

/** El armado del pedido (separado para la prueba de humo). */
export function WeeklyOrderPlanner({ data, today }: { data: Data; today: string }) {
  const [cover, setCover] = useState(String(DEFAULT_ORDER_COVER_DAYS));
  const [safety, setSafety] = useState(String(DEFAULT_SAFETY_DAYS));
  const [budget, setBudget] = useState('');
  const [edits, setEdits] = useState<Map<string, number>>(new Map());
  const [copied, setCopied] = useState<string | null>(null);

  const coverDays = Number(cover);
  const safetyDays = Number(safety);
  const budgetCents = budget.trim() ? parsePEN(budget) : undefined;
  const problem =
    !Number.isInteger(coverDays) || coverDays < 1 || coverDays > MAX_COVER_DAYS
      ? `Los días a cubrir van de 1 a ${MAX_COVER_DAYS}.`
      : !Number.isInteger(safetyDays) || safetyDays < 0 || safetyDays > 30
        ? 'El stock de seguridad va de 0 a 30 días.'
        : budgetCents === null
          ? 'El presupuesto debe ser un monto, por ejemplo 500 o 500.50.'
          : null;

  const proj = useMemo(() => projectSales({ sales: data.sales, products: data.products, today }), [data, today]);
  const plan = useMemo(
    () => (problem ? null : weeklyOrder({ ...data, today, projections: proj }, { coverDays, safetyDays, ...(budgetCents != null ? { budgetCents } : {}) })),
    [data, today, proj, problem, coverDays, safetyDays, budgetCents],
  );
  const shown = plan ? withEdits(plan, edits) : null;

  function edit(l: WeeklyLine, value: string) {
    const n = Number(value.replace(',', '.'));
    if (value.trim() === '' || !Number.isFinite(n) || n < 0) return;
    setEdits((prev) => new Map(prev).set(l.productId, n));
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
    } catch {
      prompt('Copia el pedido:', text);
    }
  }

  return (
    <div className="weekly-order">
      <div className="row wrap">
        <label className="field">Días a cubrir <input type="number" min={1} max={MAX_COVER_DAYS} value={cover} onChange={(e) => setCover(e.target.value)} /></label>
        <label className="field">Seguridad (días) <input type="number" min={0} max={30} value={safety} onChange={(e) => setSafety(e.target.value)} /></label>
        <label className="field">Presupuesto (opcional) <input inputMode="decimal" placeholder="Sin tope" value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
        {edits.size > 0 && <button type="button" onClick={() => setEdits(new Map())}>Deshacer cambios</button>}
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
      <p className="muted">
        {CONFIDENCE_LABEL[proj.confidence]} ({proj.weeks ? `${proj.weeks} semanas de ventas` : 'menos de una semana de ventas'}). Se pide lo que se vende en los días de entrega del proveedor
        + {coverDays || 'N'} días + {safetyDays || 0} de seguridad, menos lo que hay, y nunca menos que el mínimo.
      </p>
      {shown && (
        <>
          <div className="stat-cards">
            <StatCard label="Costo del pedido" value={formatPEN(shown.costCents)} hint={shown.budgetCents != null ? `de ${formatPEN(shown.budgetCents)} de presupuesto` : undefined} />
            <StatCard label="Proveedores" value={shown.orders.length} />
            <StatCard label="Productos" value={shown.orders.reduce((s, o) => s + o.lines.length, 0)} />
          </div>
          {shown.orders.length === 0 && <p className="muted">Con la venta esperada, el stock alcanza: no hace falta pedir nada.</p>}
          {shown.orders.map((o) => {
            const key = o.supplier?.id ?? 'sin-proveedor';
            return (
              <div key={key} className="card order">
                <div className="row wrap">
                  <h2>{o.supplier?.name ?? 'Sin proveedor'}</h2>
                  <small className="muted">
                    {o.supplier ? (o.supplier.leadDays ? `entrega en ${o.supplier.leadDays} días` : 'días de entrega sin anotar') : 'asigna un proveedor en Vitrina › Productos'}
                    {o.supplier?.phone ? ` · ${o.supplier.phone}` : ''} · {formatPEN(o.costCents)}{o.withoutCost ? ` (+${o.withoutCost} sin costo)` : ''}
                  </small>
                  <button type="button" onClick={() => copy(weeklyOrderText(o, data.business), key)}>{copied === key ? 'Copiado' : 'Copiar para WhatsApp'}</button>
                </div>
                <ul className="plain weekly-lines">
                  {o.lines.map((l) => (
                    <li key={l.productId}>
                      <input className="weekly-qty"
                        type="number"
                        min={0}
                        step={l.unit === 'kg' ? 0.001 : l.caseUnits ?? 1}
                        aria-label={`Pedir de ${l.name}`}
                        defaultValue={l.quantity}
                        key={`${l.productId}-${l.quantity}`}
                        onBlur={(e) => edit(l, e.target.value)}
                      />{' '}

                      {l.unit === 'kg' ? 'kg' : 'und.'}
                      {l.cases != null && l.caseUnits ? ` (${l.cases} × ${l.caseUnits})` : ''} × <strong>{l.name}</strong>{' '}
                      <small className="muted block">
                        hay {qty(l.stock)}, se venden {qty(l.perDay)} al día · clase {l.cls}
                        {l.costCents != null ? ` · ${formatPEN(l.costCents)}` : ' · sin costo'}
                        {l.rules.length > 0 ? ` · ${l.rules.map((r) => RULE_LABEL[r]).join(', ')}` : ''}
                      </small>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {shown.outOfBudget.length > 0 && (
            <div className="card">
              <h2>Fuera por presupuesto</h2>
              <ul className="plain">
                {shown.outOfBudget.map((l) => (
                  <li key={l.productId}>{qty(l.needed)} × {l.name} <small className="muted">({l.costCents != null ? formatPEN(l.costCents) : 'sin costo'})</small></li>
                ))}
              </ul>
            </div>
          )}
          <div className="row end">
            <button type="button" disabled={!shown.orders.length} onClick={() => downloadText(`pedido_semana_${today}.csv`, weeklyOrderCsv(shown))}>Exportar CSV</button>
          </div>
        </>
      )}
    </div>
  );
}
