import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { localDayKey } from '../../domain/closing';
import { productCost } from '../../domain/margin';
import { formatPEN, parsePEN } from '../../domain/money';
import { DEFAULT_OVERSTOCK_DAYS, OVERSTOCK_DAYS, overstockList, storeOffers } from '../../domain/overstock';
import { productLabel } from '../../domain/productProfile';
import { projectSales } from '../../domain/projection';
import type { Promotion } from '../../domain/promotions';
import {
  bestDealAmount, DEFAULT_DEAL_SETTINGS, dealLabel, dealProblem, evaluateDeal, VERDICT_LABEL, type DealKind, type DealResult, type SupplierDeal,
} from '../../domain/supplierDeal';
import type { Product, Sale } from '../../domain/types';
import { PageHeader, StatCard } from '../facturo';

interface Data { products: Product[]; sales: Sale[]; promotions: Promotion[] }
const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(2));

/**
 * Almacén › Ofertas (bloque 165): las ofertas vigentes de la tienda, el sobrestock (con «Poner en oferta» → Vitrina ›
 * Precios y ofertas) y el evaluador de promociones del proveedor. Cálculos en `domain/overstock.ts` y `supplierDeal.ts`.
 */
export function OffersView({ onOffer }: { onOffer?: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([repo.listProducts(), repo.listSales(1_000_000), repo.listPromotions()])
      .then(([products, sales, promotions]) => alive && setData({ products, sales, promotions }))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <section>
      <PageHeader title="Ofertas" description="Lo que está en oferta, lo que sobra en el almacén y si conviene la promoción que ofrece el proveedor." />
      {failed && <p className="error">No se pudieron leer los datos. Revisa la conexión y vuelve a entrar.</p>}
      {!failed && !data && <p className="muted" role="status">Calculando…</p>}
      {data && <OffersReport data={data} today={localDayKey(new Date().toISOString())} onOffer={onOffer} />}
    </section>
  );
}

/** El contenido ya con datos (separado para la prueba de humo). */
export function OffersReport({ data, today, onOffer }: { data: Data; today: string; onOffer?: () => void }) {
  const [days, setDays] = useState<number>(DEFAULT_OVERSTOCK_DAYS);
  const proj = useMemo(() => projectSales({ sales: data.sales, products: data.products, today }), [data, today]);
  const offers = storeOffers(data.promotions, data.products, today);
  const over = overstockList(data.products, proj, data.promotions, today, days);
  const parked = over.reduce((s, r) => s + (r.valueCents ?? 0), 0);

  return (
    <div className="offers">
      <h2>Ofertas vigentes</h2>
      {offers.length === 0 ? (
        <p className="muted">No hay ofertas vigentes hoy.</p>
      ) : (
        <ul className="plain">
          {offers.map((o) => (
            <li key={o.id}><strong>{o.name}</strong>: {o.label}{o.to ? <small className="muted"> · hasta el {o.to}</small> : null}</li>
          ))}
        </ul>
      )}

      <h2>Sobrestock</h2>
      <div className="row wrap">
        <label className="field">
          Stock para más de
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {OVERSTOCK_DAYS.map((d) => <option key={d} value={d}>{d} días</option>)}
          </select>
        </label>
        {onOffer && over.length > 0 && <button type="button" onClick={onOffer}>Poner en oferta</button>}
      </div>
      {over.length === 0 ? (
        <p className="muted">Nada sobra: todo lo que tiene stock se vende en menos de {days} días.</p>
      ) : (
        <>
          <p>{over.length} producto{over.length === 1 ? '' : 's'} con {formatPEN(parked)} parados (a costo). Conviene ponerlos en oferta o pedir menos.</p>
          <ul className="plain">
            {over.map((r) => (
              <li key={r.productId}>
                <strong>{r.name}</strong>: {qty(r.stock)} en stock, {r.coverDays == null ? 'no se vende' : `para ${r.coverDays} días`}
                {r.valueCents != null ? ` · ${formatPEN(r.valueCents)}` : ''}
                {r.onOffer && <small className="muted"> · ya está en oferta</small>}
              </li>
            ))}
          </ul>
        </>
      )}

      <DealEvaluator products={data.products} perDayOf={(id) => proj.byProduct.get(id)?.perDay ?? 0} />
    </div>
  );
}

function DealEvaluator({ products, perDayOf }: { products: Product[]; perDayOf: (id: string) => number }) {
  const options = useMemo(
    () => products.filter((p) => p.active && !p.combo?.length && p.unit === 'und').sort((a, b) => productLabel(a).localeCompare(productLabel(b), 'es')),
    [products],
  );
  const [productId, setProductId] = useState('');
  const [kind, setKind] = useState<DealKind>('gratis');
  const [a, setA] = useState('3');
  const [b, setB] = useState('2');
  const [caseUnits, setCaseUnits] = useState('');
  const [monthly, setMonthly] = useState(String(DEFAULT_DEAL_SETTINGS.monthlyCostPct));
  const [cost, setCost] = useState('');
  const product = options.find((p) => p.id === productId);
  const savedCost = product ? productCost(product, products) : undefined;
  // El costo del proveedor puede cambiar con la promoción: se usa el escrito o, si no, el guardado.
  const costCents = cost.trim() ? parsePEN(cost) : savedCost ?? null;
  const deal: SupplierDeal = kind === 'gratis' ? { kind, buy: Number(a), pay: Number(b) } : { kind, pct: Number(a), minCases: Number(b) };
  const units = Number(caseUnits || product?.caseUnits || 1);
  const monthlyPct = Number(monthly.replace(',', '.'));
  const problem = !product
    ? null
    : costCents == null || costCents <= 0
      ? 'Escribe el costo por unidad (con IGV)'
      : dealProblem(deal) ?? (!Number.isInteger(units) || units < 1 ? 'Las unidades por caja deben ser un entero desde 1' : !(monthlyPct >= 0 && monthlyPct <= 20) ? 'El costo mensual del dinero va de 0 % a 20 %' : null);
  const input = product && !problem
    ? { unitCostCents: costCents!, priceCents: product.priceCents, stock: product.stock, perDay: perDayOf(product.id), caseUnits: units, ...(product.perishable && product.shelfLifeDays ? { shelfLifeDays: product.shelfLifeDays } : {}) }
    : null;
  const settings = { ...DEFAULT_DEAL_SETTINGS, monthlyCostPct: monthlyPct };
  const result = input ? evaluateDeal(deal, input, kind === 'gratis' ? 1 : deal.minCases!, settings) : null;
  const best = input ? bestDealAmount(deal, input, settings) : null;

  return (
    <div className="card deal">
      <h2>¿Conviene la promoción del proveedor?</h2>
      <div className="row wrap">
        <label className="field">
          Producto
          <select value={productId} onChange={(e) => { setProductId(e.target.value); setCost(''); }}>
            <option value="">Elige…</option>
            {options.map((p) => <option key={p.id} value={p.id}>{productLabel(p)}</option>)}
          </select>
        </label>
        <label className="field">
          Promoción
          <select value={kind} onChange={(e) => { const k = e.target.value as DealKind; setKind(k); setA(k === 'gratis' ? '3' : '10'); setB(k === 'gratis' ? '2' : '20'); }}>
            <option value="gratis">Cajas gratis (3 al precio de 2)</option>
            <option value="descuento">Descuento por volumen</option>
          </select>
        </label>
        <label className="field">{kind === 'gratis' ? 'Cajas que llevas' : 'Descuento %'} <input inputMode="decimal" value={a} onChange={(e) => setA(e.target.value)} /></label>
        <label className="field">{kind === 'gratis' ? 'Cajas que pagas' : 'Cajas mínimas'} <input inputMode="numeric" value={b} onChange={(e) => setB(e.target.value)} /></label>
        <label className="field">Costo por unidad (S/) <input inputMode="decimal" placeholder={savedCost != null ? (savedCost / 100).toFixed(2) : 'con IGV'} value={cost} onChange={(e) => setCost(e.target.value)} /></label>
        <label className="field">Unidades por caja <input inputMode="numeric" placeholder={String(product?.caseUnits ?? 1)} value={caseUnits} onChange={(e) => setCaseUnits(e.target.value)} /></label>
        <label className="field">Costo del dinero al mes (%) <input inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></label>
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
      {result && product && <DealSummary result={result} best={best} label={dealLabel(deal)} kind={kind} perDay={perDayOf(product.id)} />}
    </div>
  );
}

function DealSummary({ result: r, best, label, kind, perDay }: { result: DealResult; best: DealResult | null; label: string; kind: DealKind; perDay: number }) {
  const amountText = (x: DealResult) => (kind === 'gratis' ? `${x.amount} ${x.amount === 1 ? 'vez' : 'veces'} (${x.units} und.)` : `${x.amount} cajas (${x.units} und.)`);
  return (
    <div className={`deal-result deal-${r.verdict}`} role="status">
      <p><strong>{VERDICT_LABEL[r.verdict]}</strong>: {label}, se venden {qty(perDay)} al día. {r.reasons.join(' ')}</p>
      <div className="stat-cards">
        <StatCard label="Pagas" value={formatPEN(r.payCents)} hint={`en vez de ${formatPEN(r.normalCents)}`} />
        <StatCard label="Días para venderlo" value={r.daysToSell ?? '—'} />
        <StatCard label="Podría vencer" value={`${r.unitsAtRisk} und.`} hint={r.riskCents ? formatPEN(r.riskCents) : undefined} />
        <StatCard label="Plata parada" value={formatPEN(r.holdingCents)} />
        <StatCard label="Ahorro neto" value={formatPEN(r.netCents)} hint={`ganancia extra ${formatPEN(r.extraProfitCents)}`} />
      </div>
      <p>{best ? `Lo que sí conviene: ${amountText(best)}, ahorro neto ${formatPEN(best.netCents)}.` : 'Con esta venta no conviene ninguna cantidad.'}</p>
    </div>
  );
}
