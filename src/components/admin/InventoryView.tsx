import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { countAdjustment, receiptProblem, receiptReducer, receiptUnits } from '../../domain/inventory';
import { restockList } from '../../domain/restock';
import { orderText, ordersToCsv, suggestedOrders, type SuggestedOrder, type Supplier } from '../../domain/suppliers';
import { downloadText } from '../../export/download';
import { localDayKey } from '../../domain/closing';
import { parseQty } from '../../domain/scale';
import type { Product, Sale, StockMovement } from '../../domain/types';
import { coverDaysProblem, DEFAULT_COVER_DAYS, DEFAULT_WINDOW_DAYS, MAX_COVER_DAYS, velocityOrders, type VelocityOrder } from '../../domain/velocity';
import { printElement } from '../../print/printElement';
import { repo } from '../../data';
import { CameraScanner } from '../../scanner/CameraScanner';
import { ScanInput } from '../../scanner/ScanInput';
import { scanFeedback } from '../../scanner/feedback';
import { ExpiryView } from './ExpiryView';
import { WasteReport } from './WasteReport';
import { WASTE_REASONS, wasteLabel, wasteProblem, type WasteReason } from '../../domain/waste';
import { PurchasesView } from './PurchasesView';
import { SUPPLIER_RETURN_REASONS, supplierReturnProblem, type SupplierReturnReason } from '../../domain/supplierReturns';
import { formatPEN } from '../../domain/money';
import { SuppliersView } from './SuppliersView';
import { CategoryCount } from './CategoryCount';
import { NegativeStock } from './NegativeStock';

type Mode = 'recepcion' | 'conteo' | 'categoria' | 'mermas' | 'devolucion' | 'reponer' | 'vencimientos' | 'compras' | 'proveedores';

/** Admin › Inventario: recepción de mercadería por escaneo y ajuste por conteo físico. */
export function InventoryView({ user }: { user: string }) {
  const [mode, setMode] = useState<Mode>('recepcion');
  return (
    <section>
      <div className="tabs small">
        <button className={mode === 'recepcion' ? 'selected' : ''} onClick={() => setMode('recepcion')}>Recepción</button>
        <button className={mode === 'conteo' ? 'selected' : ''} onClick={() => setMode('conteo')}>Conteo / ajuste</button>
        <button className={mode === 'categoria' ? 'selected' : ''} onClick={() => setMode('categoria')}>Conteo por categoría</button>
        <button className={mode === 'mermas' ? 'selected' : ''} onClick={() => setMode('mermas')}>Mermas</button>
        <button className={mode === 'devolucion' ? 'selected' : ''} onClick={() => setMode('devolucion')}>Devolver a proveedor</button>
        <button className={mode === 'reponer' ? 'selected' : ''} onClick={() => setMode('reponer')}>Por reponer</button>
        <button className={mode === 'vencimientos' ? 'selected' : ''} onClick={() => setMode('vencimientos')}>Vencimientos</button>
        <button className={mode === 'compras' ? 'selected' : ''} onClick={() => setMode('compras')}>Compras</button>
        <button className={mode === 'proveedores' ? 'selected' : ''} onClick={() => setMode('proveedores')}>Proveedores</button>
      </div>
      {mode === 'recepcion' && <Receipt user={user} />}
      {mode === 'conteo' && <Count user={user} />}
      {mode === 'categoria' && <CategoryCount user={user} />}
      {mode === 'mermas' && <Waste user={user} />}
      {mode === 'devolucion' && <SupplierReturn user={user} />}
      {mode === 'reponer' && <Restock />}
      {mode === 'vencimientos' && <ExpiryView />}
      {mode === 'compras' && <PurchasesView />}
      {mode === 'proveedores' && <SuppliersView user={user} />}
    </section>
  );
}

function useScanner(onProduct: (p: Product, qty: number) => void) {
  const [message, setMessage] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const handle = useCallback(
    async (code: string, qty = 1) => {
      const p = await repo.findProductByBarcode(code);
      if (!p) {
        scanFeedback(false);
        setMessage({ text: `Código ${code} no registrado (o inactivo). Créalo en Productos.`, kind: 'error' });
        return;
      }
      scanFeedback(true);
      setMessage({ text: `${qty > 1 ? qty + ' × ' : ''}${p.name}`, kind: 'ok' });
      onProduct(p, qty);
    },
    [onProduct],
  );
  return { message, setMessage, handle };
}

function ScanBar({ onCode, inputRef }: { onCode: (code: string, qty?: number) => void; inputRef: React.RefObject<HTMLInputElement | null> }) {
  const [camera, setCamera] = useState(false);
  return (
    <>
      <div className="scan-bar">
        <ScanInput ref={inputRef} onCode={onCode} />
        <button type="button" onClick={() => setCamera((c) => !c)}>{camera ? 'Cerrar cámara' : '📷 Cámara'}</button>
      </div>
      {camera && <CameraScanner onCode={(c) => onCode(c, 1)} />}
    </>
  );
}

function Receipt({ user }: { user: string }) {
  const [lines, dispatch] = useReducer(receiptReducer, []);
  const [supplier, setSupplier] = useState('');
  const [supplierNames, setSupplierNames] = useState<string[]>([]);
  useEffect(() => {
    repo.listSuppliers().then((list) => setSupplierNames(list.map((x) => x.name)));
  }, []);
  const [doc, setDoc] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const onProduct = useCallback((product: Product, quantity: number) => dispatch({ type: 'scan', product, quantity }), []);
  const { message, setMessage, handle } = useScanner(onProduct);

  async function confirmReceipt() {
    const problem = receiptProblem(lines);
    if (problem) return setMessage({ text: problem, kind: 'error' });
    const today = localDayKey(new Date().toISOString());
    const past = lines.filter((l) => l.expiresOn && l.expiresOn < today);
    if (past.length && !confirm(`Ya venció: ${past.map((l) => l.name).join(', ')}. ¿Registrar igual?`)) return;
    if (!confirm(`¿Registrar el ingreso de ${receiptUnits(lines)} unidades en ${lines.length} productos?`)) return;
    setBusy(true);
    try {
      await repo.registerReceipt({ lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, ...(l.expiresOn ? { expiresOn: l.expiresOn } : {}) })), supplier, document: doc, user });
      setMessage({ text: `Ingreso registrado: ${receiptUnits(lines)} unidades. Ya está en el kardex.`, kind: 'ok' });
      dispatch({ type: 'clear' });
      setSupplier('');
      setDoc('');
    } catch (e) {
      setMessage({ text: (e as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className="card">
      <p className="muted">Escanea cada producto que llegó. Reescanear suma 1; usa 12*código para sumar 12 de una vez.</p>
      <ScanBar onCode={handle} inputRef={inputRef} />
      {message && <p className={message.kind === 'error' ? 'error' : 'ok'}>{message.text}</p>}
      <div className="row">
        <input list="supplier-names" aria-label="Proveedor" placeholder="Proveedor (opcional)" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
        <datalist id="supplier-names">
          {supplierNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <input aria-label="Guía o factura" placeholder="N° guía o factura (opcional)" value={doc} onChange={(e) => setDoc(e.target.value)} />
      </div>
      <ul className="cart">
        {lines.length === 0 && <li className="muted">Aún no hay productos en esta recepción.</li>}
        {lines.map((l) => (
          <li key={l.productId}>
            <div className="name">
              {l.name}
              <small>stock {l.stockBefore} → {l.stockBefore + l.quantity}</small>
              <label className="expiry-input">
                <small>Vence</small>
                <input
                  type="date"
                  aria-label={`Vencimiento de ${l.name}`}
                  value={l.expiresOn ?? ''}
                  onChange={(e) => dispatch({ type: 'setExpiry', productId: l.productId, expiresOn: e.target.value })}
                />
              </label>
            </div>
            <div className="qty">
              <button type="button" aria-label="Menos" onClick={() => dispatch({ type: 'setQty', productId: l.productId, quantity: l.quantity - 1 })}>−</button>
              <input
                aria-label={`Cantidad de ${l.name}`}
                inputMode="numeric"
                value={l.quantity}
                onChange={(e) => {
                  const q = Number(e.target.value);
                  if (Number.isFinite(q)) dispatch({ type: 'setQty', productId: l.productId, quantity: q });
                }}
              />
              <button type="button" aria-label="Más" onClick={() => dispatch({ type: 'setQty', productId: l.productId, quantity: l.quantity + 1 })}>+</button>
            </div>
            <div className="line-total">+{l.quantity}</div>
            <button type="button" className="link" aria-label="Quitar" onClick={() => dispatch({ type: 'remove', productId: l.productId })}>✕</button>
          </li>
        ))}
      </ul>
      <div className="row end">
        <button type="button" disabled={!lines.length || busy} onClick={() => confirm('¿Vaciar la recepción?') && dispatch({ type: 'clear' })}>Vaciar</button>
        <button type="button" className="primary" disabled={!lines.length || busy} onClick={confirmReceipt}>
          Registrar ingreso ({receiptUnits(lines)} und.)
        </button>
      </div>
    </div>
  );
}

function Count({ user }: { user: string }) {
  const [product, setProduct] = useState<Product | null>(null);
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const [saved, setSaved] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const onProduct = useCallback((p: Product) => {
    setProduct(p);
    setCounted('');
  }, []);
  const { message, setMessage, handle } = useScanner(onProduct);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!product) return;
    const fresh = (await repo.listProducts()).find((p) => p.id === product.id) ?? product;
    const r = countAdjustment(fresh.stock, parseQty(counted), reason, fresh.unit);
    if ('error' in r) return setMessage({ text: r.error, kind: 'error' });
    await repo.addStockMovement({ productId: fresh.id, type: 'adjustment', quantity: r.diff, user, note: reason.trim() });
    setMessage({ text: `Ajuste guardado: ${fresh.name} ${r.diff > 0 ? '+' : ''}${r.diff} (queda ${fresh.stock + r.diff}).`, kind: 'ok' });
    setProduct(null);
    setCounted('');
    setSaved((n) => n + 1);
    inputRef.current?.focus();
  }

  return (
    <div className="card">
      <p className="muted">Escanea un producto, escribe cuántas unidades contaste y el motivo. La diferencia queda en el kardex.</p>
      <ScanBar onCode={handle} inputRef={inputRef} />
      {message && <p className={message.kind === 'error' ? 'error' : 'ok'}>{message.text}</p>}
      {product && (
        <form onSubmit={save} className="card inset">
          <strong>{product.name}</strong>
          <span className="muted">Stock en sistema: {product.stock}</span>
          <input autoFocus inputMode="numeric" placeholder="Unidades contadas" aria-label="Unidades contadas" value={counted} onChange={(e) => setCounted(e.target.value)} />
          <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Motivo">
            <option value="">Motivo…</option>
            <option value="Conteo físico">Conteo físico</option>
            <option value="Merma / producto dañado">Merma / producto dañado</option>
            <option value="Vencido">Vencido</option>
            <option value="Robo o pérdida">Robo o pérdida</option>
            <option value="Corrección de ingreso">Corrección de ingreso</option>
          </select>
          <div className="row end">
            <button type="button" onClick={() => setProduct(null)}>Cancelar</button>
            <button type="submit" className="primary">Guardar ajuste</button>
          </div>
        </form>
      )}
      {!product && <NegativeStock onPick={onProduct} refresh={saved} />}
    </div>
  );
}

/** Mermas con motivo (bloque 62): escanear, cantidad que sale, motivo y nota; abajo el reporte del período. */
function Waste({ user }: { user: string }) {
  const [product, setProduct] = useState<Product | null>(null);
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState<WasteReason | ''>('');
  const [note, setNote] = useState('');
  const [refresh, setRefresh] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const onProduct = useCallback((p: Product, n: number) => {
    setProduct(p);
    setQty(n > 1 ? String(n) : '');
  }, []);
  const { message, setMessage, handle } = useScanner(onProduct);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!product) return;
    const quantity = parseQty(qty);
    const problem = wasteProblem({ quantity, reason, note }, product.unit);
    if (problem) return setMessage({ text: problem, kind: 'error' });
    try {
      const m = await repo.registerWaste({ productId: product.id, quantity, reason: reason as WasteReason, note, user });
      setMessage({ text: `Merma guardada: ${product.name} −${quantity} (${wasteLabel(reason as WasteReason).toLowerCase()}), queda ${m.stockAfter}.`, kind: 'ok' });
      setProduct(null);
      setQty('');
      setNote('');
      setRefresh((n) => n + 1);
      inputRef.current?.focus();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), kind: 'error' });
    }
  }

  return (
    <>
      <div className="card">
        <p className="muted">Escanea lo que se pierde (vencido, roto, robado o consumido en la tienda). Sale del stock y queda en el kardex con su costo.</p>
        <ScanBar onCode={handle} inputRef={inputRef} />
        {message && <p className={message.kind === 'error' ? 'error' : 'ok'}>{message.text}</p>}
        {product && (
          <form onSubmit={save} className="card inset">
            <strong>{product.name}</strong>
            <span className="muted">Stock en sistema: {product.stock}</span>
            <input autoFocus inputMode="decimal" placeholder={product.unit === 'kg' ? 'Kilos que salen' : 'Unidades que salen'} aria-label="Cantidad de merma" value={qty} onChange={(e) => setQty(e.target.value)} />
            <select value={reason} onChange={(e) => setReason(e.target.value as WasteReason | '')} aria-label="Motivo de la merma">
              <option value="">Motivo…</option>
              {WASTE_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
            <input placeholder={reason === 'otro' ? 'Qué pasó (obligatorio)' : 'Nota (opcional)'} aria-label="Nota de la merma" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="row end">
              <button type="button" onClick={() => setProduct(null)}>Cancelar</button>
              <button type="submit" className="primary">Guardar merma</button>
            </div>
          </form>
        )}
      </div>
      <WasteReport refresh={refresh} />
    </>
  );
}

/** Devolución a proveedor (bloque 66): se escanea lo que vuelve, con proveedor, documento y motivo. */
function SupplierReturn({ user }: { user: string }) {
  const [lines, setLines] = useState<{ product: Product; quantity: number }[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplier, setSupplier] = useState('');
  const [document, setDocument] = useState('');
  const [reason, setReason] = useState<SupplierReturnReason | ''>('');
  const [note, setNote] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    repo.listSuppliers().then(setSuppliers);
  }, []);
  const onProduct = useCallback((p: Product, n: number) => {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.product.id === p.id);
      if (i < 0) return [...ls, { product: p, quantity: n }];
      return ls.map((l, j) => (j === i ? { ...l, quantity: l.quantity + n } : l));
    });
    setSupplier((s) => s || suppliers.find((x) => x.id === p.supplierId)?.name || '');
  }, [suppliers]);
  const { message, setMessage, handle } = useScanner(onProduct);
  const cost = lines.reduce((t, l) => (l.product.costCents == null ? t : t + Math.round(l.product.costCents * l.quantity)), 0);

  async function save() {
    const input = { lines: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })), supplier, document, reason, note };
    const problem = supplierReturnProblem(input, lines.map((l) => l.product));
    if (problem) return setMessage({ text: problem, kind: 'error' });
    if (!confirm(`¿Devolver ${lines.length} producto${lines.length === 1 ? '' : 's'} a ${supplier.trim()}? Sale del stock.`)) return;
    try {
      await repo.returnToSupplier({ ...input, user });
      setMessage({ text: `Devolución guardada: ${lines.length} producto${lines.length === 1 ? '' : 's'} a ${supplier.trim()}.`, kind: 'ok' });
      setLines([]);
      setDocument('');
      setNote('');
      inputRef.current?.focus();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), kind: 'error' });
    }
  }

  return (
    <div className="card">
      <p className="muted">Escanea lo que devuelves al proveedor (vencido o fallado). Sale del stock con su costo y queda en Compras como devolución.</p>
      <ScanBar onCode={handle} inputRef={inputRef} />
      {message && <p className={message.kind === 'error' ? 'error' : 'ok'}>{message.text}</p>}
      {lines.length > 0 && (
        <table>
          <thead><tr><th>Producto</th><th>Cantidad</th><th>En sistema</th><th></th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.product.id} className={l.quantity > l.product.stock ? 'warn' : undefined}>
                <td>{l.product.name}</td>
                <td>
                  <input
                    inputMode="decimal"
                    aria-label={`Cantidad de ${l.product.name}`}
                    value={String(l.quantity)}
                    onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: parseQty(e.target.value) } : x)))}
                  />
                </td>
                <td>{l.product.stock}</td>
                <td><button type="button" aria-label={`Quitar ${l.product.name}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row wrap">
        <label className="field grow">
          Proveedor <input list="return-suppliers" value={supplier} maxLength={80} onChange={(e) => setSupplier(e.target.value)} />
        </label>
        <datalist id="return-suppliers">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
        <label className="field">Documento (opcional) <input value={document} maxLength={40} onChange={(e) => setDocument(e.target.value)} /></label>
        <select aria-label="Motivo de la devolución" value={reason} onChange={(e) => setReason(e.target.value as SupplierReturnReason | '')}>
          <option value="">Motivo…</option>
          {SUPPLIER_RETURN_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        <label className="field grow">{reason === 'otro' ? 'Qué pasó (obligatorio)' : 'Nota (opcional)'} <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <div className="row end">
        {lines.length > 0 && <span className="muted">Costo: {formatPEN(cost)}</span>}
        <button type="button" className="primary" disabled={!lines.length} onClick={save}>Guardar devolución</button>
      </div>
    </div>
  );
}

/** Productos en su stock mínimo o debajo, con una cantidad sugerida para pedir; también agrupados por proveedor. */
function Restock() {
  const [data, setData] = useState<{ products: Product[]; orders: SuggestedOrder[]; suppliers: Supplier[]; movements: StockMovement[]; sales: Sale[]; business: string } | null>(null);
  const [view, setView] = useState<'lista' | 'pedidos' | 'ventas'>('lista');
  const [copied, setCopied] = useState<string | null>(null);
  const [cover, setCover] = useState(String(DEFAULT_COVER_DAYS));
  useEffect(() => {
    Promise.all([repo.listProducts(), repo.listSuppliers(), repo.listMovements(undefined, 1_000_000), repo.getSettings(), repo.listSales(1_000_000)]).then(([products, suppliers, movements, settings, sales]) =>
      setData({ products, suppliers, movements, sales, orders: suggestedOrders(products, suppliers, movements), business: settings.businessName }),
    );
  }, []);
  const coverDays = Number(cover);
  const coverError = coverDaysProblem(coverDays);
  const byVelocity = useMemo(
    () => (data && !coverError ? velocityOrders(data.products, data.suppliers, data.movements, data.sales, { coverDays, windowDays: DEFAULT_WINDOW_DAYS, today: localDayKey(new Date().toISOString()) }) : []),
    [data, coverDays, coverError],
  );
  if (!data) return <p className="muted">Cargando…</p>;
  const list = restockList(data.products);

  async function copy(o: SuggestedOrder, k: string) {
    const text = orderText(o, data!.business);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(k);
    } catch {
      prompt('Copia el pedido:', text);
    }
  }

  return (
    <>
      <div className="row wrap">
        <nav className="tabs small">
          <button className={view === 'lista' ? 'selected' : ''} onClick={() => setView('lista')}>Lista</button>
          <button className={view === 'pedidos' ? 'selected' : ''} onClick={() => setView('pedidos')}>Pedido por proveedor</button>
          <button className={view === 'ventas' ? 'selected' : ''} onClick={() => setView('ventas')}>Pedido por ventas</button>
        </nav>
        {view === 'pedidos' && list.length > 0 && (
          <button type="button" onClick={() => downloadText(`pedido_${localDayKey(new Date().toISOString())}.csv`, ordersToCsv(data.orders))}>Exportar CSV</button>
        )}
        {view === 'ventas' && byVelocity.length > 0 && (
          <>
            <button type="button" onClick={() => downloadText(`pedido_ventas_${localDayKey(new Date().toISOString())}.csv`, ordersToCsv(byVelocity))}>Exportar CSV</button>
            <button type="button" onClick={() => printElement(<VelocitySheet orders={byVelocity} business={data.business} coverDays={coverDays} />, { pageCss: 'size: A4; margin: 12mm;' })}>🖨 Imprimir</button>
          </>
        )}
      </div>
      {view !== 'ventas' && !list.length && <p className="muted">Nada por reponer. Define el stock mínimo de cada producto en Admin › Productos.</p>}
      {view === 'ventas' && (
        <>
          <label className="field">
            Días a cubrir <input type="number" min={1} max={MAX_COVER_DAYS} value={cover} onChange={(e) => setCover(e.target.value)} />
          </label>
          {coverError && <p className="error">{coverError}</p>}
          {!coverError && byVelocity.length === 0 && <p className="muted">Con lo que se vendió en los últimos {DEFAULT_WINDOW_DAYS} días, el stock alcanza para {coverDays} días.</p>}
          {byVelocity.map((o) => {
            const k = 'v' + (o.supplier?.id ?? 'none');
            return (
              <div key={k} className="card order">
                <div className="row">
                  <strong>{o.supplier?.name ?? 'Sin proveedor'}</strong>
                  {o.supplier?.phone && <small className="muted">{o.supplier.phone}</small>}
                  <button type="button" onClick={() => copy(o, k)}>{copied === k ? 'Copiado' : 'Copiar pedido'}</button>
                </div>
                <ul className="plain">
                  {o.lines.map((l) => (
                    <li key={l.productId}>
                      {l.quantity}{l.unit === 'kg' ? ' kg' : ''} × {l.name}{' '}
                      <small className="muted">(hay {l.stock}, se venden {l.dailyAvg} al día{l.minStock > 0 ? `, mínimo ${l.minStock}` : ''})</small>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <p className="muted">
            Calcula la venta diaria promedio de los últimos {DEFAULT_WINDOW_DAYS} días (sin anuladas ni devoluciones; los combos cuentan como sus partes) y
            sugiere lo que falta para {coverDays || 'N'} días, sin bajar del mínimo. El pedido no se envía solo.
          </p>
        </>
      )}
      {view === 'lista' && list.length > 0 && (
        <table>
          <thead>
            <tr><th>Producto</th><th>Stock</th><th>Mínimo</th><th>Pedir (sugerido)</th></tr>
          </thead>
          <tbody>
            {list.map(({ product, suggested }) => (
              <tr key={product.id} className={product.stock <= 0 ? 'warn' : ''}>
                <td>{product.name}<br /><small className="muted">{product.barcode}</small></td>
                <td>{product.stock}</td>
                <td>{product.minStock}</td>
                <td><strong>{suggested}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {view === 'pedidos' && list.length > 0 && (
        <>
          {data.suppliers.length === 0 && <p className="muted">Agrega proveedores en la pestaña Proveedores para separar el pedido por cada uno.</p>}
          {data.orders.map((o) => {
            const k = o.supplier?.id ?? 'none';
            return (
              <div key={k} className="card order">
                <div className="row">
                  <strong>{o.supplier?.name ?? 'Sin proveedor'}</strong>
                  {o.supplier?.phone && <small className="muted">{o.supplier.phone}</small>}
                  <button type="button" onClick={() => copy(o, k)}>{copied === k ? 'Copiado' : 'Copiar pedido'}</button>
                </div>
                <ul className="plain">
                  {o.lines.map((l) => (
                    <li key={l.productId}>{l.quantity}{l.unit === 'kg' ? ' kg' : ''} × {l.name} <small className="muted">(hay {l.stock}, mínimo {l.minStock})</small></li>
                  ))}
                </ul>
              </div>
            );
          })}
          <p className="muted">El pedido no se envía solo: cópialo y pégalo en WhatsApp o en un correo. El proveedor de cada producto es el habitual o, si no tiene, el de su última recepción.</p>
        </>
      )}
    </>
  );
}

/** Hoja para imprimir el pedido por ventas (bloque 80). */
function VelocitySheet({ orders, business, coverDays }: { orders: VelocityOrder[]; business: string; coverDays: number }) {
  return (
    <div className="price-list">
      <h1>{business || 'Mi Tienda'}</h1>
      <p>Pedido sugerido para {coverDays} días · {localDayKey(new Date().toISOString())}</p>
      {orders.map((o) => (
        <section key={o.supplier?.id ?? 'none'}>
          <h2>{o.supplier?.name ?? 'Sin proveedor'}{o.supplier?.phone ? ` · ${o.supplier.phone}` : ''}</h2>
          <table>
            <thead><tr><th>Producto</th><th>Código</th><th>Stock</th><th>Al día</th><th>Pedir</th></tr></thead>
            <tbody>
              {o.lines.map((l) => (
                <tr key={l.productId}>
                  <td>{l.name}</td>
                  <td className="code">{l.barcode}</td>
                  <td>{l.stock}</td>
                  <td>{l.dailyAvg}</td>
                  <td className="price">{l.quantity}{l.unit === 'kg' ? ' kg' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
