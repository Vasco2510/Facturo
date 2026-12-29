import { productLabel, labelOrId } from '../domain/productProfile';
import { useEffect, useRef, useState } from 'react';
import { repo } from '../data';
import { localDayKey } from '../domain/closing';
import { formatPEN } from '../domain/money';
import {
  PURCHASE_DOC_TYPES,
  PURCHASE_STATUS_LABELS,
  VOID_REASON_MAX,
  costUpdateOffers,
  hasAmounts,
  lineAmount,
  linesSum,
  purchaseDocChecks,
  purchaseDocReference,
  purchaseDocTypeLabel,
  type PurchaseDoc,
  type PurchaseDocStatus,
  type PurchaseDocType,
} from '../domain/purchaseDocs';
import { filterPurchaseDocs, purchaseCsvFileName, purchaseDocsToCsv, purchaseListTotals, purchaseRangeProblem } from '../domain/purchaseList';
import { downloadText } from '../export/download';
import {
  addProductLine,
  buildPurchaseDraft,
  completeAmounts,
  emptyPurchaseForm,
  formFromDoc,
  removeLine,
  setDocType,
  updateLine,
  type PurchaseForm,
} from '../domain/purchaseDraft';
import { CONFIDENCE_LABELS, fillFormFromInvoice, parseInvoiceText, readInvoicePhoto, type Confidence, type FilledField, type InvoicePhotoReader, type ParsedInvoice, type ParsedInvoiceLine } from '../domain/invoiceText';
import { supplierByName, type Supplier } from '../domain/suppliers';
import type { Product } from '../domain/types';
import { CameraScanner } from '../scanner/CameraScanner';
import { ScanInput } from '../scanner/ScanInput';
import { scanFeedback } from '../scanner/feedback';
import { useSettings } from '../settings/SettingsContext';
import { resizePurchasePhoto } from '../settings/resizeLogo';
import { ProductSearch } from './ProductSearch';
import { EmptyState, PageHeader } from './facturo';
import { Ico } from './Ico';

const today = () => localDayKey(new Date().toISOString());
const dayText = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');

/**
 * Cuentas › Comprobantes (bloque 124): las boletas y facturas de la mercadería que llega. Se toma o sube la foto y
 * se llena la plantilla al lado; las líneas se agregan escaneando o buscando el producto. Se guarda como borrador
 * (el armado está en domain/purchaseDraft.ts). «Revisar» (bloque 125) muestra cada chequeo en verde o rojo y, sin
 * errores, «Aplicar» registra la recepción y ofrece actualizar el costo de cada producto; un aplicado se puede anular.
 */
export function PurchaseDocsView({ user }: { user: string }) {
  const [docs, setDocs] = useState<PurchaseDoc[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<{ form: PurchaseForm; photo: string | null } | null>(null);
  const [reviewing, setReviewing] = useState<PurchaseDoc | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const reload = () => {
    repo.listPurchaseDocs().then(setDocs);
    repo.listProducts().then(setProducts);
  };
  useEffect(reload, []);

  async function open(doc: PurchaseDoc) {
    setMessage(null);
    const photo = doc.hasPhoto ? await repo.getPurchaseDocPhoto(doc.id) : null;
    setEditing({ form: formFromDoc(doc, products), photo });
  }

  if (reviewing) {
    return (
      <PurchaseDocReview
        user={user}
        doc={reviewing}
        docs={docs}
        products={products}
        onEdit={() => { const d = reviewing; setReviewing(null); void open(d); }}
        onClose={(text) => {
          setReviewing(null);
          setMessage(text ?? null);
          reload();
        }}
      />
    );
  }

  if (editing) {
    return (
      <PurchaseDocEditor
        user={user}
        initial={editing.form}
        initialPhoto={editing.photo}
        onClose={(text) => {
          setEditing(null);
          setMessage(text ?? null);
          reload();
        }}
      />
    );
  }

  const startNew = () => { setMessage(null); setEditing({ form: emptyPurchaseForm(today()), photo: null }); };
  return (
    <section className="purchase-docs">
      {/* Bloque 211: PageHeader con el primario; el vacío dice cómo empezar (con la foto). */}
      <PageHeader
        title="Comprobantes de compra"
        description="La factura o boleta de lo que te llegó. Queda como borrador hasta revisarla y aplicarla; al aplicarla sube el stock."
        actions={
          <button type="button" className="primary" onClick={startNew}>
            <Ico name="agregar" /> Nuevo comprobante
          </button>
        }
      />
      {message && <p className="ok" role="status">{message}</p>}
      <PurchaseDocsList docs={docs} onOpen={(d) => void open(d)} onReview={(d) => { setMessage(null); setReviewing(d); }} onNew={startNew} />
    </section>
  );
}

/** Primer y último día del mes de `day` (AAAA-MM-DD), movido `shift` meses. */
function monthRange(day: string, shift = 0): [string, string] {
  const d = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + shift, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  return [`${d.getFullYear()}-${p(d.getMonth() + 1)}-01`, `${last.getFullYear()}-${p(last.getMonth() + 1)}-${p(last.getDate())}`];
}

/**
 * Lista de comprobantes (bloque 128): buscar por proveedor, RUC o serie-número, por fecha de emisión, estado y tipo;
 * los totales de lo que quedó (aplicados con base e IGV, borradores y anulados aparte) y el CSV para el contador
 * con exactamente lo filtrado (domain/purchaseList.ts).
 */
export function PurchaseDocsList({ docs, onOpen, onReview, onNew }: { docs: PurchaseDoc[]; onOpen: (d: PurchaseDoc) => void; onReview: (d: PurchaseDoc) => void; onNew?: () => void }) {
  const [text, setText] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState<PurchaseDocStatus | 'todos'>('todos');
  const [type, setType] = useState<PurchaseDocType | 'todos'>('todos');

  if (docs.length === 0)
    return (
      <EmptyState
        icon={<Ico name="camara" />}
        title="Todavía no hay comprobantes registrados"
        text="Toca «Nuevo comprobante», toma una foto de la factura o boleta y llena los datos al lado de la foto (o pega su texto)."
        action={onNew && <button type="button" className="primary" onClick={onNew}><Ico name="camara" /> Registrar el primero</button>}
      />
    );

  const rangeError = purchaseRangeProblem(from, to);
  const list = rangeError ? [] : filterPurchaseDocs(docs, { text, from, to, status, type });
  const totals = purchaseListTotals(list);
  const setMonth = (shift: number) => { const [a, b] = monthRange(today(), shift); setFrom(a); setTo(b); };

  return (
    <>
      <div className="row wrap">
        <label className="field">Buscar <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Proveedor, RUC o F001-123" /></label>
        <label className="field">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="field">
          Estado{' '}
          <select value={status} onChange={(e) => setStatus(e.target.value as PurchaseDocStatus | 'todos')}>
            <option value="todos">Todos</option>
            {(Object.keys(PURCHASE_STATUS_LABELS) as PurchaseDocStatus[]).map((k) => <option key={k} value={k}>{PURCHASE_STATUS_LABELS[k]}</option>)}
          </select>
        </label>
        <label className="field">
          Tipo{' '}
          <select value={type} onChange={(e) => setType(e.target.value as PurchaseDocType | 'todos')}>
            <option value="todos">Todos</option>
            {PURCHASE_DOC_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
      </div>
      <div className="row wrap">
        <button type="button" onClick={() => setMonth(0)}>Este mes</button>
        <button type="button" onClick={() => setMonth(-1)}>Mes pasado</button>
        <button type="button" onClick={() => { setFrom(''); setTo(''); }}>Todas las fechas</button>
        <button type="button" disabled={!list.length} onClick={() => downloadText(purchaseCsvFileName(from, to), purchaseDocsToCsv(list))}>Exportar CSV (contador)</button>
      </div>
      {rangeError && <p className="error">{rangeError}</p>}
      {!rangeError && (
        <p className="muted" role="status">
          {list.length} {list.length === 1 ? 'comprobante' : 'comprobantes'} · Aplicados: {totals.applied.count}, base {formatPEN(totals.applied.baseCents)}, IGV {formatPEN(totals.applied.igvCents)}, total <strong>{formatPEN(totals.applied.totalCents)}</strong>
          {totals.creditCents > 0 && <> (a crédito {formatPEN(totals.creditCents)})</>}
          {totals.drafts.count > 0 && <> · Borradores por aplicar: {totals.drafts.count} ({formatPEN(totals.drafts.totalCents)})</>}
          {totals.voided.count > 0 && <> · Anulados: {totals.voided.count}</>}
        </p>
      )}
      {rangeError ? null : list.length === 0 ? (
        <p className="muted">Ningún comprobante coincide con la búsqueda.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Tipo</th><th>Número</th><th>Proveedor</th><th>Emisión</th><th className="num">Base</th><th className="num">IGV</th><th className="num">Total</th><th>Estado</th><th></th></tr>
            </thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id}>
                  <td>{purchaseDocTypeLabel(d.type)}</td>
                  <td>{d.number || <span className="muted">(sin número)</span>}</td>
                  <td>{d.supplierName || <span className="muted">—</span>}{d.supplierRuc && <><br /><small className="muted">{d.supplierRuc}</small></>}</td>
                  <td>{dayText(d.issuedOn)}</td>
                  <td className="num">{hasAmounts(d.type) ? formatPEN(d.baseCents) : '—'}</td>
                  <td className="num">{hasAmounts(d.type) ? formatPEN(d.igvCents) : '—'}</td>
                  <td className="num">{hasAmounts(d.type) ? formatPEN(d.totalCents) : '—'}</td>
                  <td>{PURCHASE_STATUS_LABELS[d.status]}{d.condition === 'credito' ? ' · crédito' : ''}{d.hasPhoto ? ' · con foto' : ''}</td>
                  <td className="row">
                    {d.status === 'borrador' && <button type="button" onClick={() => onOpen(d)}>Abrir</button>}
                    <button type="button" onClick={() => onReview(d)}>{d.status === 'borrador' ? 'Revisar' : 'Ver'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const CHECK_MARK = { ok: '✓', error: '✗', aviso: '!' } as const;

/**
 * Revisión de un comprobante (bloque 125): cada chequeo en verde (pasa), rojo (error: impide aplicar) o ámbar
 * (aviso: solo pide mirar), las líneas y los costos que se pueden actualizar. Un aplicado se ve y se puede anular.
 */
export function PurchaseDocReview({ user, doc, docs, products, onEdit, onClose }: { user: string; doc: PurchaseDoc; docs: PurchaseDoc[]; products: Product[]; onEdit: () => void; onClose: (message?: string) => void }) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const offers = costUpdateOffers(doc, products);
  const [costs, setCosts] = useState<Set<string>>(() => new Set(offers.filter((o) => o.changed).map((o) => o.productId)));
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (doc.hasPhoto) repo.getPurchaseDocPhoto(doc.id).then(setPhoto);
  }, [doc.id, doc.hasPhoto]);

  const draft = doc.status === 'borrador';
  const checks = draft ? purchaseDocChecks(doc, { products, docs, today: today() }) : [];
  const errors = checks.filter((c) => !c.ok && c.level === 'error').length;
  const byId = new Map(products.map((p) => [p.id, p]));
  const ref = purchaseDocReference(doc);

  async function apply() {
    setError(null);
    setBusy(true);
    try {
      await repo.applyPurchaseDoc({ id: doc.id, updateCosts: [...costs], user });
      const n = offers.filter((o) => o.changed && costs.has(o.productId)).length;
      onClose(`${ref} aplicado: ingresó la mercadería${n ? ` y se actualizó el costo de ${n} producto${n === 1 ? '' : 's'}` : ''}.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function doVoid() {
    setError(null);
    if (!confirm(`¿Anular ${ref}? Se descuenta del stock lo que ingresó.`)) return;
    setBusy(true);
    try {
      await repo.voidPurchaseDoc({ id: doc.id, reason, user });
      onClose(`${ref} anulado: se revirtió el ingreso con ajustes en el kardex.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const toggle = (id: string, on: boolean) => setCosts((c) => { const n = new Set(c); if (on) n.add(id); else n.delete(id); return n; });

  return (
    <section className="card purchase-editor-card">
      <div className="row wrap">
        <h2>{draft ? 'Revisar' : PURCHASE_STATUS_LABELS[doc.status]}: {ref}</h2>
        <button type="button" onClick={() => onClose()}>← Volver a la lista</button>
      </div>
      <div className="purchase-editor">
        <div className="purchase-photo">
          {photo ? (
            <>
              <div className="purchase-photo-frame"><img src={photo} alt="Foto del comprobante" style={{ width: `${zoom}%` }} /></div>
              <label className="row">
                Zoom
                <input type="range" min={100} max={400} step={25} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom de la foto" />
                <span>{zoom} %</span>
              </label>
            </>
          ) : (
            <p className="muted purchase-photo-empty">{doc.hasPhoto ? 'Cargando la foto…' : 'Sin foto.'}</p>
          )}
        </div>
        <div className="purchase-form">
          <p>
            {doc.supplierName || '(sin proveedor)'}{doc.supplierRuc ? ` · RUC ${doc.supplierRuc}` : ''} · emitido el {dayText(doc.issuedOn)}
            {doc.condition === 'credito' ? ` · a crédito, vence el ${dayText(doc.dueOn ?? '')}` : ' · contado'}
          </p>
          {hasAmounts(doc.type) && <p>Base {formatPEN(doc.baseCents)} · IGV {formatPEN(doc.igvCents)} · <strong>Total {formatPEN(doc.totalCents)}</strong></p>}
          {doc.applied && <p className="muted">Aplicado el {dayText(doc.applied.at.slice(0, 10))} por {doc.applied.user}.</p>}
          {doc.voided && <p className="muted">Anulado el {dayText(doc.voided.at.slice(0, 10))} por {doc.voided.user}: {doc.voided.reason}</p>}

          {draft && (
            <>
              <h3>Chequeos</h3>
              <ul className="purchase-checks">
                {checks.map((c, i) => {
                  const kind = c.ok ? 'ok' : c.level;
                  return (
                    <li key={`${c.id}-${i}`} className={`check-${kind}`}>
                      <span aria-hidden="true">{CHECK_MARK[kind]}</span> {c.message}
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          <h3>Líneas</h3>
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>Producto</th><th className="num">Cantidad</th>{hasAmounts(doc.type) && <th className="num">Importe</th>}</tr>
              </thead>
              <tbody>
                {doc.lines.map((l, i) => (
                  <tr key={i}>
                    <td>{labelOrId(byId.get(l.productId), '(producto que ya no existe)')}</td>
                    <td className="num">{l.quantity}</td>
                    {hasAmounts(doc.type) && <td className="num">{formatPEN(lineAmount(l))}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {draft && offers.length > 0 && (
            <>
              <h3>Actualizar costos</h3>
              <p className="muted">Costo por unidad con IGV. Marca los productos cuyo costo quieres cambiar al del comprobante (queda en la bitácora).</p>
              <ul className="purchase-costs">
                {offers.map((o) => (
                  <li key={o.productId}>
                    <label>
                      <input type="checkbox" disabled={!o.changed} checked={o.changed && costs.has(o.productId)} onChange={(e) => toggle(o.productId, e.target.checked)} />{' '}
                      {o.name}: {o.currentCents == null ? 'sin costo' : formatPEN(o.currentCents)} → <strong>{formatPEN(o.newCents)}</strong>
                      {!o.changed && <small className="muted"> (igual)</small>}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}

          {error && <p className="error" role="alert">{error}</p>}
          {draft && (
            <div className="row end wrap">
              {errors > 0 && <span className="error">{errors === 1 ? 'Hay 1 error' : `Hay ${errors} errores`}: corrígelos para aplicar.</span>}
              <button type="button" onClick={onEdit}>Editar borrador</button>
              <button type="button" className="primary" disabled={busy || errors > 0} onClick={() => void apply()}>Aplicar (ingresar mercadería)</button>
            </div>
          )}
          {doc.status === 'aplicado' && (
            voiding ? (
              <div className="row wrap">
                <label>
                  Motivo de la anulación
                  <input value={reason} maxLength={VOID_REASON_MAX} onChange={(e) => setReason(e.target.value)} />
                </label>
                <button type="button" onClick={() => setVoiding(false)}>Cancelar</button>
                <button type="button" className="danger" disabled={busy || !reason.trim()} onClick={() => void doVoid()}>Anular comprobante</button>
              </div>
            ) : (
              <div className="row end wrap">
                <button type="button" className="danger" onClick={() => setVoiding(true)}>Anular…</button>
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
}

const CONFIDENCE_CLASS: Record<Confidence, 'ok' | 'aviso' | 'error'> = { alta: 'ok', media: 'aviso', baja: 'error' };

/**
 * Lo que se llenó al leer el texto (bloque 126): cada campo con su confianza (verde alta, ámbar media, rojo «revisar»),
 * los avisos y las líneas que no se unieron a un producto (hay que agregarlas con el escáner o la búsqueda).
 */
export function InvoiceReadSummary({ filled, unmatched, warnings, onClose }: { filled: FilledField[]; unmatched: ParsedInvoiceLine[]; warnings: string[]; onClose: () => void }) {
  return (
    <div className="invoice-read" role="status">
      <div className="row wrap">
        <strong>Leído del texto: revisa antes de guardar</strong>
        <button type="button" onClick={onClose}>Ocultar</button>
      </div>
      {filled.length === 0 ? (
        <p className="muted">No se encontró ningún dato para llenar.</p>
      ) : (
        <ul className="purchase-checks">
          {filled.map((f) => {
            const kind = CONFIDENCE_CLASS[f.confidence];
            return (
              <li key={f.field} className={`check-${kind}`}>
                <span aria-hidden="true">{CHECK_MARK[kind]}</span> {f.label}: {f.value} <small>({CONFIDENCE_LABELS[f.confidence]})</small>
              </li>
            );
          })}
        </ul>
      )}
      {warnings.map((w) => <p key={w} className="warn-text">{w}</p>)}
      {unmatched.length > 0 && (
        <>
          <p>Estas líneas no se reconocieron como productos del catálogo; agrégalas escaneando o con «Buscar»:</p>
          <ul>
            {unmatched.map((l, i) => (
              <li key={i}>{l.quantity} × {l.description}{l.amountCents != null ? ` · ${formatPEN(l.amountCents)}` : ''}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * `photoReader` es el enchufe del bloque 139 (OCR o IA con visión): si se pasa uno y hay foto, aparece «Leer la foto»,
 * que llena la plantilla igual que «Pegar texto». Hoy no hay lector configurado.
 */
export function PurchaseDocEditor({ user, initial, initialPhoto, onClose, photoReader }: { user: string; initial: PurchaseForm; initialPhoto: string | null; onClose: (message?: string) => void; photoReader?: InvoicePhotoReader }) {
  const { settings } = useSettings();
  const [form, setForm] = useState(initial);
  const [photo, setPhoto] = useState(initialPhoto);
  // Una foto que llega con un comprobante nuevo (Almacén › Pedidos, bloque 254) todavía no está guardada.
  const [photoDirty, setPhotoDirty] = useState(!!initialPhoto && !initial.id);
  const [zoom, setZoom] = useState(100);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [search, setSearch] = useState(false);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanMsg, setScanMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [read, setRead] = useState<{ filled: FilledField[]; unmatched: ParsedInvoiceLine[]; warnings: string[] } | null>(null);

  useEffect(() => {
    repo.listSuppliers().then(setSuppliers);
    repo.listProducts().then(setProducts);
  }, []);

  function fillFrom(parsed: ParsedInvoice) {
    const r = fillFormFromInvoice(form, parsed, products, suppliers);
    setForm(r.form);
    setRead({ filled: r.filled, unmatched: r.unmatched, warnings: parsed.warnings });
  }

  function readPasted() {
    setError(null);
    fillFrom(parseInvoiceText(pasteText, { ownRuc: settings.ruc }));
    setPasting(false);
    setPasteText('');
  }

  async function readPhoto() {
    if (!photoReader || !photo) return;
    setError(null);
    setBusy(true);
    try {
      fillFrom(await readInvoicePhoto(photoReader, photo, { ownRuc: settings.ruc }));
    } catch (e) {
      setError(`No se pudo leer la foto: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const set = (patch: Partial<PurchaseForm>) => setForm((f) => ({ ...f, ...patch }));
  const addProduct = (p: Product, qty = 1) => setForm((f) => addProductLine(f, p, qty));

  async function onCode(code: string, qty = 1) {
    const p = await repo.findProductByBarcode(code);
    if (!p) {
      scanFeedback(false);
      setScanMsg({ text: `Código ${code} no registrado (o inactivo). Créalo en Vitrina › Productos.`, ok: false });
      return;
    }
    scanFeedback(true);
    setScanMsg({ text: `${qty > 1 ? `${qty} × ` : ''}${productLabel(p)}`, ok: true });
    addProduct(p, qty);
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      setPhoto(await resizePurchasePhoto(file));
      setPhotoDirty(true);
      setZoom(100);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const built = buildPurchaseDraft(form);
  const amounts = hasAmounts(form.type);
  const sum = 'input' in built ? linesSum(built.input.lines ?? []) : null;
  const target = 'input' in built ? (form.linesIncludeIgv ? built.input.totalCents : built.input.baseCents) ?? 0 : null;

  async function save() {
    setError(null);
    if ('error' in built) return setError(built.error);
    setBusy(true);
    try {
      const doc = await repo.savePurchaseDraft(built.input, user);
      // Si la foto falla, el siguiente intento edita este borrador en vez de crear otro.
      setForm((f) => ({ ...f, id: doc.id }));
      if (photoDirty) {
        await repo.setPurchaseDocPhoto(doc.id, photo, user);
        setPhotoDirty(false);
      }
      onClose(`Borrador guardado: ${purchaseDocTypeLabel(doc.type)} ${doc.number || '(sin número)'}.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function discard() {
    if (!form.id) return onClose();
    if (!confirm('¿Descartar este borrador y su foto? No movió stock.')) return;
    try {
      await repo.deletePurchaseDraft(form.id, user);
      onClose('Borrador descartado.');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section className="card purchase-editor-card">
      <div className="row wrap">
        <h2>{form.id ? 'Borrador de comprobante' : 'Nuevo comprobante'}</h2>
        <button type="button" onClick={() => onClose()}>← Volver a la lista</button>
      </div>
      <div className="purchase-editor">
        <div className="purchase-photo">
          {photo ? (
            <>
              <div className="purchase-photo-frame">
                <img src={photo} alt="Foto del comprobante" style={{ width: `${zoom}%` }} />
              </div>
              <label className="row">
                Zoom
                <input type="range" min={100} max={400} step={25} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom de la foto" />
                <span>{zoom} %</span>
              </label>
            </>
          ) : (
            <p className="muted purchase-photo-empty">Sin foto. Toma una foto del comprobante bien iluminada y de frente, o sube una que ya tengas.</p>
          )}
          <div className="row wrap">
            <label className="button-like">
              <Ico name="camara" /> Tomar foto
              <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void pickPhoto(f); }} />
            </label>
            <label className="button-like">
              Subir foto…
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void pickPhoto(f); }} />
            </label>
            {photo && <button type="button" onClick={() => { setPhoto(null); setPhotoDirty(true); }}>Quitar foto</button>}
          </div>
        </div>

        <div className="purchase-form">
          <div className="row wrap">
            <button type="button" onClick={() => setPasting((v) => !v)}>{pasting ? 'Cancelar' : <><Ico name="pegar" /> Pegar texto</>}</button>
            {photoReader && photo && <button type="button" disabled={busy} onClick={() => void readPhoto()}><Ico name="leer" /> Leer la foto ({photoReader.label})</button>}
            <small className="muted">Pega el texto de la factura (del PDF o del correo) y se llena la plantilla para revisar.</small>
          </div>
          {pasting && (
            <div className="invoice-paste">
              <label>
                Texto del comprobante
                <textarea rows={8} value={pasteText} placeholder={'DISTRIBUIDORA … S.A.C.\nRUC 20…\nFACTURA ELECTRÓNICA F001-123\n…'} onChange={(e) => setPasteText(e.target.value)} />
              </label>
              <div className="row end">
                <button type="button" className="primary" disabled={!pasteText.trim()} onClick={readPasted}>Leer y llenar</button>
              </div>
            </div>
          )}
          {read && <InvoiceReadSummary {...read} onClose={() => setRead(null)} />}
          <div className="form-grid">
            <label>
              Tipo
              <select value={form.type} onChange={(e) => setForm((f) => setDocType(f, e.target.value as PurchaseDocType))}>
                {PURCHASE_DOC_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
            <label>
              Serie-número
              <input value={form.number} placeholder={form.type === 'nota_venta' ? 'Número' : 'F001-123'} onChange={(e) => set({ number: e.target.value })} />
            </label>
            <label>
              RUC del proveedor
              <input value={form.supplierRuc} inputMode="numeric" maxLength={11} placeholder="11 dígitos" onChange={(e) => set({ supplierRuc: e.target.value.replace(/\D/g, '') })} />
            </label>
            <label>
              Razón social
              <input
                value={form.supplierName}
                list="purchase-suppliers"
                onChange={(e) => {
                  const name = e.target.value;
                  setForm((f) => ({ ...f, supplierName: name, supplierId: supplierByName(suppliers, name)?.id }));
                }}
              />
              <datalist id="purchase-suppliers">
                {suppliers.map((s) => <option key={s.id} value={s.name} />)}
              </datalist>
            </label>
            <label>
              Fecha de emisión
              <input type="date" value={form.issuedOn} onChange={(e) => set({ issuedOn: e.target.value })} />
            </label>
            <label>
              Condición
              <select value={form.condition} onChange={(e) => set({ condition: e.target.value as PurchaseForm['condition'] })}>
                <option value="contado">Contado</option>
                <option value="credito">Crédito</option>
              </select>
            </label>
            {form.condition === 'credito' && (
              <label>
                Vence
                <input type="date" value={form.dueOn} onChange={(e) => set({ dueOn: e.target.value })} />
              </label>
            )}
          </div>

          {amounts && (
            <>
              <div className="form-grid">
                <label>Base (op. gravada) S/<input inputMode="decimal" value={form.base} onChange={(e) => set({ base: e.target.value })} /></label>
                <label>IGV S/<input inputMode="decimal" value={form.igv} onChange={(e) => set({ igv: e.target.value })} /></label>
                <label>Total S/<input inputMode="decimal" value={form.total} onChange={(e) => set({ total: e.target.value })} /></label>
              </div>
              <div className="row wrap">
                <button type="button" onClick={() => setForm(completeAmounts)}>Completar IGV y total</button>
                <label>
                  <input type="checkbox" checked={form.linesIncludeIgv} onChange={(e) => set({ linesIncludeIgv: e.target.checked })} /> Los costos de las líneas incluyen IGV
                </label>
              </div>
            </>
          )}

          <h3>Líneas</h3>
          <div className="scan-bar">
            <ScanInput ref={scanRef} onCode={(c, q) => void onCode(c, q)} />
            <button type="button" onClick={() => setCamera((c) => !c)}>{camera ? 'Cerrar cámara' : <><Ico name="camara" /> Cámara</>}</button>
            <button type="button" onClick={() => setSearch((s) => !s)}><Ico name="buscar" /> Buscar</button>
          </div>
          {camera && <CameraScanner onCode={(c) => void onCode(c, 1)} />}
          {search && <ProductSearch onPick={(p) => addProduct(p)} onClose={() => setSearch(false)} />}
          {scanMsg && <p className={scanMsg.ok ? 'ok' : 'error'}>{scanMsg.text}</p>}
          {form.lines.length === 0 ? (
            <p className="muted">Escanea o busca cada producto del comprobante. Si escaneas el mismo otra vez, suma la cantidad.</p>
          ) : (
            <div className="table-scroll">
              <table className="purchase-lines">
                <thead>
                  <tr><th>Producto</th><th>Cantidad</th><th>Costo unit. S/</th>{amounts && <th>Importe S/</th>}<th>Vence</th><th></th></tr>
                </thead>
                <tbody>
                  {form.lines.map((l, i) => (
                    <tr key={l.productId}>
                      <td>{l.name}{l.unit === 'kg' ? <small className="muted"> (kg)</small> : null}</td>
                      <td><input inputMode="decimal" aria-label={`Cantidad de ${l.name}`} value={l.quantity} onChange={(e) => setForm((f) => updateLine(f, i, { quantity: e.target.value }))} /></td>
                      <td><input inputMode="decimal" aria-label={`Costo unitario de ${l.name}`} value={l.unitCost} onChange={(e) => setForm((f) => updateLine(f, i, { unitCost: e.target.value }))} /></td>
                      {amounts && <td><input inputMode="decimal" aria-label={`Importe de ${l.name}`} placeholder="opcional" value={l.amount} onChange={(e) => setForm((f) => updateLine(f, i, { amount: e.target.value }))} /></td>}
                      <td><input type="date" aria-label={`Vencimiento de ${l.name}`} value={l.expiresOn ?? ''} onChange={(e) => setForm((f) => updateLine(f, i, { expiresOn: e.target.value }))} /></td>
                      <td><button type="button" aria-label={`Quitar ${l.name}`} onClick={() => setForm((f) => removeLine(f, i))}>✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {amounts && sum != null && target != null && form.lines.length > 0 && (
            <p className={Math.abs(sum - target) <= 1 ? 'ok-text' : 'warn-text'}>
              Las líneas suman {formatPEN(sum)}; {form.linesIncludeIgv ? 'el total' : 'la base (sin IGV)'} es {formatPEN(target)}.
            </p>
          )}

          <label>
            Nota
            <input value={form.note} maxLength={200} onChange={(e) => set({ note: e.target.value })} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row end wrap">
            {form.id && <button type="button" className="danger" onClick={() => void discard()}>Descartar borrador</button>}
            <button type="button" className="primary" disabled={busy} onClick={() => void save()}>Guardar borrador</button>
          </div>
        </div>
      </div>
    </section>
  );
}
