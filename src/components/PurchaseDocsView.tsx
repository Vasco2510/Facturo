import { useEffect, useRef, useState } from 'react';
import { repo } from '../data';
import { localDayKey } from '../domain/closing';
import { formatPEN } from '../domain/money';
import {
  PURCHASE_DOC_TYPES,
  PURCHASE_STATUS_LABELS,
  hasAmounts,
  linesSum,
  purchaseDocTypeLabel,
  type PurchaseDoc,
  type PurchaseDocType,
} from '../domain/purchaseDocs';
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
import { supplierByName, type Supplier } from '../domain/suppliers';
import type { Product } from '../domain/types';
import { CameraScanner } from '../scanner/CameraScanner';
import { ScanInput } from '../scanner/ScanInput';
import { scanFeedback } from '../scanner/feedback';
import { resizePurchasePhoto } from '../settings/resizeLogo';
import { ProductSearch } from './ProductSearch';

const today = () => localDayKey(new Date().toISOString());
const dayText = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');

/**
 * Cuentas › Comprobantes (bloque 124): las boletas y facturas de la mercadería que llega. Se toma o sube la foto y
 * se llena la plantilla al lado; las líneas se agregan escaneando o buscando el producto. Se guarda como borrador
 * (el armado está en domain/purchaseDraft.ts). Revisar y aplicar (sube el stock) llega en el bloque 125.
 */
export function PurchaseDocsView({ user }: { user: string }) {
  const [docs, setDocs] = useState<PurchaseDoc[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<{ form: PurchaseForm; photo: string | null } | null>(null);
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

  return (
    <section className="card">
      <div className="row wrap">
        <h2>Comprobantes de compra</h2>
        <button type="button" className="primary" onClick={() => { setMessage(null); setEditing({ form: emptyPurchaseForm(today()), photo: null }); }}>
          + Nuevo comprobante
        </button>
      </div>
      <p className="muted">Registra la factura o boleta de lo que te llegó: toma una foto y llena los datos al lado. Queda como borrador hasta revisarlo y aplicarlo.</p>
      {message && <p className="ok" role="status">{message}</p>}
      {docs.length === 0 ? (
        <p className="muted">Todavía no hay comprobantes registrados.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Tipo</th><th>Número</th><th>Proveedor</th><th>Emisión</th><th className="num">Total</th><th>Estado</th><th></th></tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td>{purchaseDocTypeLabel(d.type)}</td>
                  <td>{d.number || <span className="muted">(sin número)</span>}</td>
                  <td>{d.supplierName || <span className="muted">—</span>}</td>
                  <td>{dayText(d.issuedOn)}</td>
                  <td className="num">{hasAmounts(d.type) ? formatPEN(d.totalCents) : '—'}</td>
                  <td>{PURCHASE_STATUS_LABELS[d.status]}{d.hasPhoto ? ' · 📷' : ''}</td>
                  <td>{d.status === 'borrador' && <button type="button" onClick={() => void open(d)}>Abrir</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PurchaseDocEditor({ user, initial, initialPhoto, onClose }: { user: string; initial: PurchaseForm; initialPhoto: string | null; onClose: (message?: string) => void }) {
  const [form, setForm] = useState(initial);
  const [photo, setPhoto] = useState(initialPhoto);
  const [photoDirty, setPhotoDirty] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [search, setSearch] = useState(false);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanMsg, setScanMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    repo.listSuppliers().then(setSuppliers);
  }, []);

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
    setScanMsg({ text: `${qty > 1 ? `${qty} × ` : ''}${p.name}`, ok: true });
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
              📷 Tomar foto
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
            <button type="button" onClick={() => setCamera((c) => !c)}>{camera ? 'Cerrar cámara' : '📷 Cámara'}</button>
            <button type="button" onClick={() => setSearch((s) => !s)}>🔍 Buscar</button>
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
                  <tr><th>Producto</th><th>Cantidad</th><th>Costo unit. S/</th>{amounts && <th>Importe S/</th>}<th></th></tr>
                </thead>
                <tbody>
                  {form.lines.map((l, i) => (
                    <tr key={l.productId}>
                      <td>{l.name}{l.unit === 'kg' ? <small className="muted"> (kg)</small> : null}</td>
                      <td><input inputMode="decimal" aria-label={`Cantidad de ${l.name}`} value={l.quantity} onChange={(e) => setForm((f) => updateLine(f, i, { quantity: e.target.value }))} /></td>
                      <td><input inputMode="decimal" aria-label={`Costo unitario de ${l.name}`} value={l.unitCost} onChange={(e) => setForm((f) => updateLine(f, i, { unitCost: e.target.value }))} /></td>
                      {amounts && <td><input inputMode="decimal" aria-label={`Importe de ${l.name}`} placeholder="opcional" value={l.amount} onChange={(e) => setForm((f) => updateLine(f, i, { amount: e.target.value }))} /></td>}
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
