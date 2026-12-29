/**
 * Vitrina › Precios y ofertas (bloques 241–244): la sección dedicada a decidir precios.
 * - Costos de factura: la foto (IA con visión) o el texto de la factura → costo de UNA unidad por producto; guardar el
 *   costo. Nunca toca el stock.
 * - Precio sugerido: precio razonable por producto (costo, mercado, rotación) con su justificación; aplicar.
 * - Plan de ofertas: lo que tiene mucho stock o no rota → combo, por mayor, 2 por S/ X o N×M con margen mínimo; aplicar.
 * Toda la lógica está en `domain/invoiceCosts.ts`, `domain/priceAdvisor.ts`, `domain/offerPlanner.ts` y `domain/rotation.ts`.
 */
import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { aiAvailable, readInvoiceWithAi, safeStorage } from '../../data/aiClient';
import { localDayKey } from '../../domain/closing';
import { comboUnitCost } from '../../domain/combos';
import { invoiceFromParsed, invoiceFromReadingFile, unitCostExplain, unitCostOffers, unitCosts, unitCostsCsv, PACK_SOURCE_LABEL, type InvoiceRead } from '../../domain/invoiceCosts';
import { parseInvoiceText } from '../../domain/invoiceText';
import type { MarketPrice } from '../../domain/marketPrices';
import { formatPEN } from '../../domain/money';
import { OFFERS_STORAGE_KEY, OFFER_KIND_LABEL, normalizeOffers, planOffers, type OfferConfig, type OfferProposal } from '../../domain/offerPlanner';
import { ACTION_LABEL, ADVISOR_STORAGE_KEY, ROLE_LABEL, lastPriceChanges, adviceLogText, advisePrices, normalizeAdvisor, type AdviceFilter, type AdvisorConfig, type PriceAdvice } from '../../domain/priceAdvisor';
import { nextInternalCode } from '../../domain/productRegister';
import { productLabel } from '../../domain/productProfile';
import { isPromotionOn, type Promotion } from '../../domain/promotions';
import { rotations } from '../../domain/rotation';
import type { PricingConfig } from '../../domain/suggestedPrice';
import type { Product, Sale } from '../../domain/types';
import { downloadText } from '../../export/download';
import { useSettings } from '../../settings/SettingsContext';
import { resizePurchasePhoto } from '../../settings/resizeLogo';
import { Ico } from '../Ico';

type Tab = 'costos' | 'precios' | 'ofertas';
type Msg = { text: string; kind: 'ok-text' | 'error' | 'warn-text' } | null;

const TABS: { id: Tab; label: string }[] = [
  { id: 'costos', label: 'Costos de factura' },
  { id: 'precios', label: 'Precio sugerido' },
  { id: 'ofertas', label: 'Plan de ofertas' },
];

function readStored<T>(key: string, normalize: (raw: unknown) => T): T {
  try {
    const raw = safeStorage()?.getItem(key);
    return normalize(raw ? JSON.parse(raw) : null);
  } catch {
    return normalize(null);
  }
}
function store(key: string, value: unknown) {
  try {
    safeStorage()?.setItem(key, JSON.stringify(value));
  } catch {
    /* sin almacenamiento: vale para esta sesión */
  }
}

export function PricingStudio({ user }: { user: string }) {
  const { settings } = useSettings();
  const [tab, setTab] = useState<Tab>('costos');
  const [products, setProducts] = useState<Product[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [market, setMarket] = useState<MarketPrice[]>([]);
  const [promos, setPromos] = useState<Promotion[]>([]);
  const [lastChange, setLastChange] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<Msg>(null);

  const load = async () => {
    try {
      const [p, s, m, pr, ch] = await Promise.all([
        repo.listProducts(),
        repo.listSales(1_000_000),
        repo.listMarketPrices().catch(() => []),
        repo.listPromotions(),
        repo.listAllPriceChanges().catch(() => []),
      ]);
      setLastChange(lastPriceChanges(ch));
      setProducts(p);
      setSales(s);
      setMarket(m);
      setPromos(pr);
    } catch (e) {
      setMsg({ text: (e as Error).message, kind: 'error' });
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => void load(), []);

  const now = useMemo(() => new Date(), [products, sales]);
  const rot = useMemo(() => rotations(products, sales, now), [products, sales, now]);
  const done = (text: string) => {
    setMsg({ text, kind: 'ok-text' });
    void load();
  };

  return (
    <section className="pricing-studio" aria-labelledby="pricing-title">
      <h2 id="pricing-title">Precios y ofertas</h2>
      <p className="muted">
        Del costo real de cada unidad al precio de venta y a las ofertas que mueven el stock. Las sugerencias explican de dónde
        salen; nada cambia hasta que tú lo apliques.
      </p>
      <nav className="tabs small" role="tablist" aria-label="Partes de Precios y ofertas">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'selected' : ''} onClick={() => {
              setTab(t.id);
              setMsg(null);
            }}>
            {t.label}
          </button>
        ))}
      </nav>
      {msg && (
        <p className={msg.kind} role="status">
          {msg.text}
        </p>
      )}
      {loading ? (
        <p className="muted">Cargando…</p>
      ) : tab === 'costos' ? (
        <InvoiceCostsPanel products={products} user={user} onDone={done} onError={(t) => setMsg({ text: t, kind: 'error' })} onGoPrices={() => setTab('precios')} />
      ) : tab === 'precios' ? (
        <AdvicePanel products={products} market={market} rot={rot} lastChange={lastChange} now={now} pricing={settings.pricing} minMargin={settings.minMarginPct} user={user} onDone={done} onError={(t) => setMsg({ text: t, kind: 'error' })} />
      ) : (
        <OffersPanel products={products} sales={sales} promos={promos} rot={rot} now={now} user={user} onDone={done} onError={(t) => setMsg({ text: t, kind: 'error' })} />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Costos de factura

function InvoiceCostsPanel(props: { products: Product[]; user: string; onDone: (t: string) => void; onError: (t: string) => void; onGoPrices: () => void }) {
  const [invoice, setInvoice] = useState<InvoiceRead | null>(null);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const ai = aiAvailable();

  const result = useMemo(() => {
    if (!invoice) return null;
    // Las líneas a las que la persona les eligió producto llevan su código: es la coincidencia más fuerte.
    const inv: InvoiceRead = {
      ...invoice,
      lines: invoice.lines.map((l, i) => {
        const p = overrides[i] ? props.products.find((x) => x.id === overrides[i]) : undefined;
        return p ? { ...l, code: p.barcode } : l;
      }),
    };
    return { inv, r: unitCosts(inv, props.products) };
  }, [invoice, overrides, props.products]);
  const offers = useMemo(() => (result ? unitCostOffers(result.r, props.products) : []), [result, props.products]);
  useEffect(() => setChosen(new Set(offers.filter((o) => o.changed).map((o) => o.productId))), [offers]);

  async function readPhoto(file: File) {
    setBusy('Leyendo la foto con IA…');
    try {
      const photo = await resizePurchasePhoto(file);
      const r = await readInvoiceWithAi(photo);
      if (!r.ok) return props.onError(`${r.message}. Puedes pegar el texto de la factura abajo.`);
      setOverrides({});
      setInvoice(r.invoice);
    } catch (e) {
      props.onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function readFile(file: File) {
    const inv = invoiceFromReadingFile(await file.text());
    if (!inv) return props.onError('El archivo no es una lectura de factura (.json) o no trae líneas de productos.');
    setOverrides({});
    setInvoice(inv);
  }

  function readText() {
    const parsed = parseInvoiceText(text);
    if (!parsed.lines.length) return props.onError('No se encontraron líneas de productos en el texto. Cada línea: cantidad, descripción, valor unitario e importe.');
    setOverrides({});
    setInvoice(invoiceFromParsed(parsed));
  }

  async function saveCosts() {
    const list = offers.filter((o) => chosen.has(o.productId));
    if (!list.length) return;
    setBusy('Guardando costos…');
    let ok = 0;
    try {
      for (const o of list) {
        const p = props.products.find((x) => x.id === o.productId);
        if (!p) continue;
        await repo.saveProduct({ ...p, costCents: o.newCents }, props.user);
        ok++;
      }
      props.onDone(`Listo: costo actualizado en ${ok} producto${ok === 1 ? '' : 's'}. El stock no cambió. Revisa el precio sugerido.`);
    } catch (e) {
      props.onError(`Se guardaron ${ok}; luego falló: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  const sorted = useMemo(() => [...props.products].sort((a, b) => productLabel(a).localeCompare(productLabel(b), 'es')), [props.products]);

  return (
    <div className="pricing-panel" role="tabpanel" aria-label="Costos de factura">
      <div className="card">
        <h3>1. La factura</h3>
        <p className="muted">
          Saca el costo de cada unidad: importe de la línea con IGV ÷ (cantidad + bonificación) × unidades por paquete («X12», «PQ 6»,
          «DISPLAY 24» o lo que diga la ficha del producto). Solo calcula costos: el stock no se mueve.
        </p>
        <label className="field">
          <span>
            <Ico name="camara" /> Foto de la factura {ai ? '(la lee la IA)' : '(la lectura con IA necesita la nube)'}
          </span>
          <input type="file" accept="image/*" capture="environment" disabled={!ai || !!busy} onChange={(e) => e.target.files?.[0] && void readPhoto(e.target.files[0])} />
        </label>
        <label className="field">
          <span>
            <Ico name="descargar" /> O abre la lectura que hizo Claude en la PC (archivo .json)
          </span>
          <input type="file" accept=".json,application/json" disabled={!!busy} onChange={(e) => e.target.files?.[0] && void readFile(e.target.files[0])} />
        </label>
        <label className="field">
          <span>
            <Ico name="pegar" /> O pega el texto de la factura
          </span>
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="2 GASEOSA INCA KOLA 500ML X12 21.19 42.38" />
        </label>
        <div className="row">
          <button onClick={readText} disabled={!text.trim() || !!busy}>
            <Ico name="leer" /> Calcular desde el texto
          </button>
        </div>
        {busy && (
          <p className="muted" role="status">
            {busy}
          </p>
        )}
      </div>

      {result && (
        <div className="card">
          <h3>2. Costo por unidad</h3>
          <p className="muted">
            {[result.inv.supplierName, result.inv.number, result.inv.issuedOn].filter(Boolean).join(' · ') || 'Factura sin cabecera legible'} · leído por {result.inv.via}
          </p>
          <p className="muted">{result.r.igv.text}.</p>
          {result.r.warnings.map((w) => (
            <p key={w} className="warn-text">
              {w}
            </p>
          ))}
          <ul className="cost-lines">
            {result.r.lines.map((l) => (
              <li key={l.index} className={`cost-line conf-${l.confidence}`}>
                <div className="cost-line-head">
                  <strong>{l.description}</strong>
                  <span className={`badge ${l.confidence === 'baja' ? 'warn' : ''}`}>{l.confidence === 'alta' ? 'Seguro' : l.confidence === 'media' ? 'Revisar' : 'Revisar con cuidado'}</span>
                </div>
                <label className="field">
                  Producto
                  <select value={l.productId ?? ''} onChange={(e) => setOverrides({ ...overrides, [l.index]: e.target.value })}>
                    <option value="">— Elige el producto —</option>
                    {sorted.map((p) => (
                      <option key={p.id} value={p.id}>
                        {productLabel(p)}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="cost-explain">{unitCostExplain(l)}</p>
                <p className="muted">
                  Unidades por paquete: {l.pack.units} ({PACK_SOURCE_LABEL[l.pack.source]})
                  {l.currentCostCents != null && l.changePct != null ? ` · costo actual ${formatPEN(l.currentCostCents)} (${l.changePct > 0 ? '+' : ''}${l.changePct} %)` : ''}
                </p>
                {l.warnings.map((w) => (
                  <p key={w} className="warn-text small">
                    {w}
                  </p>
                ))}
              </li>
            ))}
          </ul>
          <div className="row">
            <button onClick={() => downloadText(`costos-unitarios-${localDayKey(new Date().toISOString())}.csv`, unitCostsCsv(result.inv, result.r))}>
              <Ico name="descargar" /> Descargar lista (CSV)
            </button>
          </div>
        </div>
      )}

      {offers.length > 0 && (
        <div className="card">
          <h3>3. Guardar costos</h3>
          <ul className="plain-list">
            {offers.map((o) => (
              <li key={o.productId}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={chosen.has(o.productId)}
                    onChange={(e) => {
                      const next = new Set(chosen);
                      if (e.target.checked) next.add(o.productId);
                      else next.delete(o.productId);
                      setChosen(next);
                    }}
                  />
                  {o.name}: {o.currentCents == null ? 'sin costo' : formatPEN(o.currentCents)} → <strong>{formatPEN(o.newCents)}</strong>
                  {!o.changed && <span className="muted"> (igual)</span>}
                </label>
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="primary" disabled={!chosen.size || !!busy} onClick={() => void saveCosts()}>
              Guardar {chosen.size} costo{chosen.size === 1 ? '' : 's'}
            </button>
            <button onClick={props.onGoPrices}>Ver precio sugerido</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Precio sugerido

const FILTERS: { id: AdviceFilter; label: string }[] = [
  { id: 'cambios', label: 'Con cambio' },
  { id: 'perdida', label: 'A pérdida' },
  { id: 'sin-precio', label: 'Sin precio' },
  { id: 'subir', label: 'Subir' },
  { id: 'bajar', label: 'Bajar' },
  { id: 'todos', label: 'Todos' },
];

const pctField = (v: number) => String(Math.round(v * 100) / 100);

function AdvicePanel(props: {
  products: Product[];
  market: MarketPrice[];
  rot: ReturnType<typeof rotations>;
  lastChange: Map<string, string>;
  now: Date;
  pricing: PricingConfig;
  minMargin: number | null;
  user: string;
  onDone: (t: string) => void;
  onError: (t: string) => void;
}) {
  const [filter, setFilter] = useState<AdviceFilter>('cambios');
  const [query, setQuery] = useState('');
  const [cfg, setCfg] = useState<AdvisorConfig>(() => readStored(ADVISOR_STORAGE_KEY, normalizeAdvisor));
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const plan = useMemo(
    () => advisePrices(props.products, { pricing: props.pricing, minMarginPct: props.minMargin, market: props.market, rotations: props.rot, now: props.now, config: cfg, lastPriceChangeAt: props.lastChange }, filter),
    [props.products, props.pricing, props.minMargin, props.market, props.rot, props.lastChange, props.now, cfg, filter],
  );
  const q = query.trim().toLowerCase();
  const rows = q ? plan.rows.filter((r) => r.name.toLowerCase().includes(q) || r.category.toLowerCase().includes(q)) : plan.rows;
  const byId = useMemo(() => new Map(props.products.map((p) => [p.id, p])), [props.products]);
  const problem = (a: PriceAdvice): string | null => {
    const tier = byId.get(a.productId)?.wholesale?.find((t) => t.priceCents >= a.suggestedCents);
    return tier ? `Su precio por mayor desde ${tier.minQty} (${formatPEN(tier.priceCents)}) dejaría de ser menor: cámbialo primero` : null;
  };
  const setNum = (path: 'cost' | 'market' | 'current' | 'marketPremiumPct' | 'maxStepPct', raw: string) => {
    const v = Number(raw.replace(',', '.'));
    if (!Number.isFinite(v)) return;
    const next = path === 'cost' || path === 'market' || path === 'current' ? { ...cfg, weights: { ...cfg.weights, [path]: v } } : { ...cfg, [path]: v };
    const clean = normalizeAdvisor(next);
    setCfg(clean);
    store(ADVISOR_STORAGE_KEY, clean);
  };

  async function apply(list: PriceAdvice[]) {
    const ok = list.filter((a) => a.action !== 'mantener' && !problem(a));
    if (!ok.length) return;
    setBusy(true);
    let n = 0;
    try {
      for (const a of ok) {
        const p = byId.get(a.productId);
        if (!p) continue;
        // Un producto de la plantilla sin precio se queda inactivo: se activa en «Cargar mi tienda» o en Productos.
        await repo.saveProduct({ ...p, priceCents: a.suggestedCents }, props.user);
        n++;
      }
      setChosen(new Set());
      props.onDone(`${adviceLogText(n)}. Cada cambio quedó en el historial de precios.`);
    } catch (e) {
      props.onError(`Se aplicaron ${n}; luego falló: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const s = plan.summary;
  return (
    <div className="pricing-panel" role="tabpanel" aria-label="Precio sugerido">
      <div className="kpis">
        <span className="kpi"><strong>{s.total}</strong> con costo</span>
        <span className="kpi"><strong>{s.subir}</strong> subir</span>
        <span className="kpi"><strong>{s.bajar}</strong> bajar</span>
        <span className="kpi"><strong>{s.poner}</strong> sin precio</span>
        <span className={`kpi ${s.perdida ? 'bad' : ''}`}><strong>{s.perdida}</strong> a pérdida</span>
      </div>
      <details className="card">
        <summary>Cómo se calcula y pesos</summary>
        <p className="muted">
          Precio = (costo × (1 + margen de la categoría) · peso del costo + mediana del mercado × (1 + recargo de bodega) · peso del
          mercado + precio actual · peso del actual) ÷ suma de pesos, ajustado por rotación (lento {cfg.slowAdjPct} %, rápido +{cfg.fastAdjPct} %).
          Nunca baja del margen mínimo ({props.minMargin ?? cfg.fallbackMinMarginPct} %), no pasa {cfg.maxAboveMarketPct} % sobre el mercado y cambia
          como mucho {cfg.maxStepPct} % por vez. Los márgenes por categoría y las terminaciones se editan en Productos › Precio sugerido.
        </p>
        <div className="row wrap">
          <label className="field">Peso del costo<input inputMode="decimal" defaultValue={pctField(cfg.weights.cost)} onBlur={(e) => setNum('cost', e.target.value)} /></label>
          <label className="field">Peso del mercado<input inputMode="decimal" defaultValue={pctField(cfg.weights.market)} onBlur={(e) => setNum('market', e.target.value)} /></label>
          <label className="field">Peso del precio actual<input inputMode="decimal" defaultValue={pctField(cfg.weights.current)} onBlur={(e) => setNum('current', e.target.value)} /></label>
          <label className="field">Recargo de bodega (%)<input inputMode="decimal" defaultValue={pctField(cfg.marketPremiumPct)} onBlur={(e) => setNum('marketPremiumPct', e.target.value)} /></label>
          <label className="field">Cambio máximo por vez (%)<input inputMode="decimal" defaultValue={pctField(cfg.maxStepPct)} onBlur={(e) => setNum('maxStepPct', e.target.value)} /></label>
        </div>
      </details>
      <div className="row wrap">
        <div role="radiogroup" aria-label="Qué sugerencias ver" className="row wrap">
          {FILTERS.map((f) => (
            <button key={f.id} role="radio" aria-checked={filter === f.id} className={filter === f.id ? 'selected' : ''} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        <label className="field grow">
          Buscar
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nombre o categoría" />
        </label>
      </div>
      {rows.length === 0 ? (
        <p className="muted">
          {plan.summary.total === 0 ? 'Todavía ningún producto tiene costo: léelo de una factura en «Costos de factura».' : 'Ninguna sugerencia en este grupo.'}
        </p>
      ) : (
        <>
          <div className="row">
            <button className="primary" disabled={!chosen.size || busy} onClick={() => void apply(rows.filter((r) => chosen.has(r.productId)))}>
              Aplicar {chosen.size} precio{chosen.size === 1 ? '' : 's'}
            </button>
            <button onClick={() => setChosen(new Set(rows.filter((r) => r.action !== 'mantener' && !problem(r)).map((r) => r.productId)))}>Elegir todos</button>
          </div>
          <ul className="advice-list">
            {rows.map((a) => {
              const pb = problem(a);
              return (
                <li key={a.productId} className={`card advice action-${a.action}`}>
                  <div className="advice-head">
                    <label className="check">
                      <input
                        type="checkbox"
                        disabled={a.action === 'mantener' || !!pb}
                        checked={chosen.has(a.productId)}
                        onChange={(e) => {
                          const next = new Set(chosen);
                          if (e.target.checked) next.add(a.productId);
                          else next.delete(a.productId);
                          setChosen(next);
                        }}
                      />
                      <strong>{a.name}</strong>
                    </label>
                    <span className="badge">{ACTION_LABEL[a.action]}</span>
                    <span className="badge">Confianza {a.confidence}</span>
                    <span className="badge">{ROLE_LABEL[a.role]} · revisar cada {a.reviewDays} días</span>
                  </div>
                  <p className="advice-price">
                    {a.currentCents > 0 ? formatPEN(a.currentCents) : 'sin precio'} → <strong>{formatPEN(a.suggestedCents)}</strong>
                    <span className="muted"> · margen {a.marginAfter} % · costo {formatPEN(a.costCents)}</span>
                  </p>
                  <ol className="why">
                    {a.why.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ol>
                  {pb && <p className="warn-text">{pb}</p>}
                  {a.action !== 'mantener' && !pb && (
                    <div className="row">
                      <button disabled={busy} onClick={() => void apply([a])}>
                        Aplicar {formatPEN(a.suggestedCents)}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {plan.noCost.length > 0 && (
        <p className="muted">
          {plan.noCost.length} producto{plan.noCost.length === 1 ? '' : 's'} activo{plan.noCost.length === 1 ? '' : 's'} sin costo (no se les puede sugerir
          precio): {plan.noCost.slice(0, 8).map((x) => x.name).join(', ')}
          {plan.noCost.length > 8 ? '…' : ''}.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Plan de ofertas

function OffersPanel(props: {
  products: Product[];
  sales: Sale[];
  promos: Promotion[];
  rot: ReturnType<typeof rotations>;
  now: Date;
  user: string;
  onDone: (t: string) => void;
  onError: (t: string) => void;
}) {
  const [cfg, setCfg] = useState<OfferConfig>(() => readStored(OFFERS_STORAGE_KEY, normalizeOffers));
  const [busy, setBusy] = useState<string | null>(null);
  const today = localDayKey(props.now.toISOString());
  const withPromotion = useMemo(() => new Set(props.promos.filter((p) => isPromotionOn(p, today)).map((p) => p.productId)), [props.promos, today]);
  const plan = useMemo(
    () => planOffers(props.products, { sales: props.sales, rotations: props.rot, now: props.now, today, config: cfg, withPromotion }),
    [props.products, props.sales, props.rot, props.now, today, cfg, withPromotion],
  );
  const byId = useMemo(() => new Map(props.products.map((p) => [p.id, p])), [props.products]);
  const setNum = (k: keyof OfferConfig, raw: string) => {
    const v = Number(raw.replace(',', '.'));
    if (!Number.isFinite(v)) return;
    const clean = normalizeOffers({ ...cfg, [k]: v });
    setCfg(clean);
    store(OFFERS_STORAGE_KEY, clean);
  };

  async function apply(o: OfferProposal) {
    setBusy(o.id);
    try {
      const a = o.apply;
      if (a.type === 'mayor') {
        const p = byId.get(a.productId)!;
        await repo.saveProduct({ ...p, wholesale: [...(p.wholesale ?? []), a.tier] }, props.user);
        props.onDone(`Listo: ${productLabel(p)} ahora tiene precio por mayor (${o.title}).`);
      } else if (a.type === 'promocion') {
        await repo.savePromotion(a.input, props.user);
        props.onDone(`Listo: promoción «${o.title}» de ${byId.get(a.input.productId)?.name ?? ''} hasta el ${a.input.to}.`);
      } else {
        const cost = comboUnitCost(a.items, props.products);
        await repo.saveProduct(
          { barcode: nextInternalCode(props.products), name: a.name, priceCents: a.priceCents, unit: 'und', active: true, category: a.category, combo: a.items, ...(cost != null ? { costCents: cost } : {}) },
          props.user,
        );
        props.onDone(`Listo: creado «${a.name}» a ${formatPEN(a.priceCents)} con código interno. Al venderlo descuenta el stock de sus partes.`);
      }
    } catch (e) {
      props.onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="pricing-panel" role="tabpanel" aria-label="Plan de ofertas">
      <div className="kpis">
        <span className="kpi"><strong>{plan.candidates.length}</strong> por mover</span>
        <span className="kpi"><strong>{formatPEN(plan.stockValueCents)}</strong> parado en stock (a costo)</span>
      </div>
      <details className="card">
        <summary>Reglas del plan</summary>
        <p className="muted">
          Entran los productos con stock para {cfg.minCoverDays} días o más, sin ventas en 30 días, sobre su stock máximo o perecibles que no
          alcanzan a venderse. Ninguna oferta deja menos de {cfg.keepMarginPct} % de margen ni pasa {cfg.maxDiscountPct} % de descuento. El efecto
          es una estimación (cada 1 % de descuento sube las ventas {cfg.elasticity} % más {cfg.visibilityPct} % por tener la oferta a la vista).
        </p>
        <div className="row wrap">
          <label className="field">Margen que debe quedar (%)<input inputMode="decimal" defaultValue={cfg.keepMarginPct} onBlur={(e) => setNum('keepMarginPct', e.target.value)} /></label>
          <label className="field">Descuento máximo (%)<input inputMode="decimal" defaultValue={cfg.maxDiscountPct} onBlur={(e) => setNum('maxDiscountPct', e.target.value)} /></label>
          <label className="field">Días de stock para entrar<input inputMode="numeric" defaultValue={cfg.minCoverDays} onBlur={(e) => setNum('minCoverDays', e.target.value)} /></label>
          <label className="field">Días de la promoción<input inputMode="numeric" defaultValue={cfg.promoDays} onBlur={(e) => setNum('promoDays', e.target.value)} /></label>
        </div>
      </details>
      {plan.candidates.length === 0 ? (
        <p className="muted">Nada parado: ningún producto con costo tiene stock de más. Vuelve a mirar cuando llegue un pedido grande.</p>
      ) : (
        <ul className="offer-list">
          {plan.candidates.map((c) => (
            <li key={c.productId} className="card offer-candidate">
              <div className="advice-head">
                <strong>{c.name}</strong>
                <span className="badge">margen {c.marginPct} %</span>
              </div>
              <p className="muted">
                {c.reasons.join(' · ')} · {formatPEN(Math.round(c.stock * c.costCents))} a costo
              </p>
              {c.blocked && <p className="warn-text">{c.blocked}</p>}
              <ul className="proposals">
                {c.proposals.map((o) => (
                  <li key={o.id} className={`proposal kind-${o.kind}`}>
                    <div className="advice-head">
                      <span className="badge">{OFFER_KIND_LABEL[o.kind]}</span>
                      <strong>{o.title}</strong>
                      <span className="muted">−{o.discountPct} % · margen {o.marginAfter} %</span>
                    </div>
                    <ol className="why">
                      {o.why.slice(1).map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ol>
                    <button disabled={!!busy} onClick={() => void apply(o)}>
                      <Ico name={o.kind === 'combo' ? 'paquete' : o.kind === 'mayor' ? 'etiqueta' : 'regalo'} /> {o.kind === 'combo' ? 'Crear combo' : o.kind === 'mayor' ? 'Poner precio por mayor' : 'Crear promoción'}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {plan.noCost.length > 0 && (
        <p className="muted">
          Con stock de más pero sin costo (no se puede calcular una oferta segura): {plan.noCost.slice(0, 8).map((x) => x.name).join(', ')}
          {plan.noCost.length > 8 ? '…' : ''}.
        </p>
      )}
    </div>
  );
}
