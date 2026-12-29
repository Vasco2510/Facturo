import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { aiIntakePort } from '../../data/aiClient';
import { GuidedIntake } from './GuidedIntake';
import { inboxPending, inboxState, intakeMemory, newIntake, type PurchaseIntake } from '../../domain/invoiceInbox';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { PURCHASE_STATUS_LABELS, type PurchaseDoc, type PurchaseDocStatus } from '../../domain/purchaseDocs';
import { filterPurchaseDocs } from '../../domain/purchaseList';
import { buildPurchaseDraft, emptyPurchaseForm, formFromDoc, type PurchaseForm } from '../../domain/purchaseDraft';
import { INTAKE_STEP_LABELS, intakeForm, orderDetail, orderRows, orderSummary, runIntake, type IntakeResult, type IntakeStepId, type PendingLine } from '../../domain/supplierIntake';
import type { Product } from '../../domain/types';
import { resizePurchasePhoto } from '../../settings/resizeLogo';
import { Ico } from '../Ico';
import { PurchaseDocEditor, PurchaseDocReview } from '../PurchaseDocsView';

const today = () => localDayKey(new Date().toISOString());
const dayText = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');

type Screen =
  | { kind: 'lista' }
  | { kind: 'detalle'; doc: PurchaseDoc }
  | { kind: 'leyendo'; photo: string; step: IntakeStepId | null; result: IntakeResult | null; saved: PurchaseDoc | null }
  | { kind: 'editar'; form: PurchaseForm; photo: string | null; pending: PendingLine[]; warnings: string[] }
  | { kind: 'revisar'; doc: PurchaseDoc }
  | { kind: 'guiado'; intake: PurchaseIntake; doc: PurchaseDoc | null; header: PurchaseForm; photo: string | null };

/**
 * Almacén › Pedidos (bloque 254): cada pedido que llega con su factura o boleta. «Nuevo pedido» toma la foto, una IA
 * la copia a texto y otra la ordena en productos (`runIntake`); la persona revisa lo identificado en la plantilla, lo
 * guarda como borrador y, al aplicarlo, sube el stock (lo de Cuentas › Comprobantes). La foto queda guardada con el
 * pedido; la lista se puede buscar y cada pedido abre su detalle.
 *
 * Bloque 262 (almacén de facturas): apenas se lee, la factura queda guardada como borrador con su foto y su lectura
 * («Por procesar»), aunque nadie la procese en ese momento; luego se abre y se sigue paso a paso sin volver a leerla.
 */
export function OrdersView({ user }: { user: string }) {
  const [docs, setDocs] = useState<PurchaseDoc[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [screen, setScreen] = useState<Screen>({ kind: 'lista' });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () => {
    repo.listPurchaseDocs().then(setDocs);
    repo.listProducts().then(setProducts);
  };
  useEffect(reload, []);
  const memory = useMemo(() => intakeMemory(docs, new Set(products.map((p) => p.id))), [docs, products]);

  const back = (text?: string) => {
    setScreen({ kind: 'lista' });
    setMessage(text ?? null);
    setError(null);
    reload();
  };

  async function startWithPhoto(file: File) {
    setMessage(null);
    setError(null);
    let photo: string;
    try {
      photo = await resizePurchasePhoto(file);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    const port = aiIntakePort();
    if (!port.transcribe && !port.direct) {
      // Sin la nube no hay IA: la plantilla se abre con la foto al lado (y «Pegar texto» para ordenarlo sin IA).
      setScreen({ kind: 'editar', form: emptyPurchaseForm(today()), photo, pending: [], warnings: ['Este equipo no tiene IA (solo con la nube): llena la plantilla mirando la foto o usa «Pegar texto».'] });
      return;
    }
    setScreen({ kind: 'leyendo', photo, step: null, result: null, saved: null });
    const result = await runIntake(photo, port, (step) => setScreen((s) => (s.kind === 'leyendo' ? { ...s, step } : s)));
    setScreen((s) => (s.kind === 'leyendo' ? { ...s, step: null, result } : s));
    const saved = await keepInInbox(photo, result);
    setScreen((s) => (s.kind === 'leyendo' ? { ...s, saved } : s));
  }

  /** Bloque 262: la factura leída se guarda al momento en el almacén (borrador con foto y lectura, sin productos aún). */
  async function keepInInbox(photo: string, result: IntakeResult): Promise<PurchaseDoc | null> {
    try {
      const suppliers = await repo.listSuppliers();
      const header = result.read ? intakeForm(result.read, products, suppliers, today(), { supplierCodes: memory.supplierCodes }).form : emptyPurchaseForm(today());
      let built = buildPurchaseDraft({ ...header, lines: [] });
      if ('error' in built) built = buildPurchaseDraft(emptyPurchaseForm(today()));
      if ('error' in built) throw new Error(built.error);
      const intake = result.read ? newIntake(result.read, new Date().toISOString()) : undefined;
      const doc = await repo.savePurchaseDraft({ ...built.input, ...(intake ? { intake } : {}) }, user);
      await repo.setPurchaseDocPhoto(doc.id, photo, user);
      return (await repo.getPurchaseDoc(doc.id)) ?? doc;
    } catch (e) {
      setError(`No se pudo guardar la factura en el almacén: ${(e as Error).message}`);
      return null;
    }
  }

  /** La plantilla con lo que se unió solo; si la factura ya está en el almacén, edita ese mismo borrador. */
  async function toTemplate(photo: string | null, intake: PurchaseIntake | null, doc: PurchaseDoc | null) {
    const suppliers = await repo.listSuppliers();
    if (!intake) {
      const form = doc ? formFromDoc(doc, products) : emptyPurchaseForm(today());
      setScreen({ kind: 'editar', form, photo, pending: [], warnings: doc ? [] : ['No se pudo leer la foto: llena la plantilla mirándola.'] });
      return;
    }
    const r = intakeForm(intake.read, products, suppliers, today(), { supplierCodes: memory.supplierCodes });
    const keep = doc ? formFromDoc(doc, products) : null;
    const form = keep ? { ...keep, lines: keep.lines.length ? keep.lines : r.form.lines } : r.form;
    setScreen({ kind: 'editar', form, photo, pending: keep?.lines.length ? [] : r.pending, warnings: r.warnings });
  }

  /** Bloque 258: lo leído pasa al inventario producto por producto (2 a la vez), campo por campo. */
  async function toGuided(photo: string | null, intake: PurchaseIntake, doc: PurchaseDoc | null) {
    const suppliers = await repo.listSuppliers();
    const header = doc ? formFromDoc(doc, products) : intakeForm(intake.read, products, suppliers, today(), { supplierCodes: memory.supplierCodes }).form;
    setScreen({ kind: 'guiado', intake: doc?.intake ?? intake, doc, header: { ...header, lines: [] }, photo });
  }

  /** Abrir una factura del almacén: con su foto, sigue donde se quedó. */
  async function resume(doc: PurchaseDoc) {
    if (!doc.intake) return;
    const photo = doc.hasPhoto ? await repo.getPurchaseDocPhoto(doc.id) : null;
    await toGuided(photo, doc.intake, doc);
  }

  async function edit(doc: PurchaseDoc) {
    const photo = doc.hasPhoto ? await repo.getPurchaseDocPhoto(doc.id) : null;
    setScreen({ kind: 'editar', form: formFromDoc(doc, products), photo, pending: [], warnings: [] });
  }

  if (screen.kind === 'guiado') {
    const { photo, intake } = screen;
    return (
      <GuidedIntake
        user={user}
        intake={intake}
        initialDoc={screen.doc}
        header={screen.header}
        photo={screen.doc ? null : photo}
        products={products}
        memory={memory}
        onReview={(doc) => setScreen({ kind: 'revisar', doc })}
        onTemplate={(doc) => void toTemplate(photo, doc?.intake ?? intake, doc)}
        onBack={back}
      />
    );
  }

  if (screen.kind === 'revisar') {
    return <PurchaseDocReview user={user} doc={screen.doc} docs={docs} products={products} onEdit={() => void edit(screen.doc)} onClose={back} />;
  }

  if (screen.kind === 'editar') {
    return (
      <div className="orders-edit">
        {(screen.pending.length > 0 || screen.warnings.length > 0) && (
          <section className="card" aria-label="Lo que falta revisar">
            {screen.warnings.map((w) => <p key={w} className="warn-text">{w}</p>)}
            {screen.pending.length > 0 && (
              <>
                <p>Estas líneas de la factura no se unieron con un producto. Agrégalas en la plantilla con «Buscar producto» o regístralas antes en Vitrina › Registrar:</p>
                <ul className="orders-pending">
                  {screen.pending.map((l) => (
                    <li key={l.index}>{l.description} · cantidad {l.quantity}{l.amountCents != null ? ` · ${formatPEN(l.amountCents)}` : ''}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
        <PurchaseDocEditor user={user} initial={screen.form} initialPhoto={screen.photo} onClose={(text) => back(text ? `${text} Revísalo y súmalo al inventario desde la lista.` : undefined)} />
      </div>
    );
  }

  if (screen.kind === 'leyendo') {
    const { photo, step, result, saved } = screen;
    return (
      <section className="card" aria-busy={!result}>
        <div className="row wrap">
          <button type="button" onClick={() => back()}><Ico name="atras" /> Volver a los pedidos</button>
          <h2>Leyendo la factura</h2>
        </div>
        <div className="purchase-editor">
          <div className="purchase-photo">
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- zona con scroll (axe scrollable-region-focusable) */}
            <div className="purchase-photo-frame" tabIndex={0} role="region" aria-label="Foto de la factura">
              <img src={photo} alt="Foto de la factura" style={{ width: '100%' }} />
            </div>
          </div>
          <div className="purchase-form">
            <ol className="intake-steps">
              {/* Bloque 257: cada paso en el orden en que se hizo (primero la foto en un paso; si falla, los dos pasos). */}
              {result?.log.map((l) => (
                <li key={l.step} className={l.ok ? 'ok' : 'error'}>
                  {INTAKE_STEP_LABELS[l.step]} <span className="muted">· {l.ok ? l.detail : `no se pudo: ${l.detail}`}</span>
                </li>
              ))}
              {step && !result && <li className="activo">{INTAKE_STEP_LABELS[step]} <span className="muted">· en curso…</span></li>}
            </ol>
            {result && <IntakeFound result={result} products={products} />}
            {saved && <p className="ok" role="status">Guardada en el almacén como «{inboxState(saved).label}». Puedes procesarla ahora o después.</p>}
            {result && (
              <div className="row wrap">
                {result.read && (
                  <button type="button" className="primary" onClick={() => void toGuided(photo, saved?.intake ?? newIntake(result.read!, new Date().toISOString()), saved)}>
                    Pasar al inventario paso a paso
                  </button>
                )}
                <button type="button" className={result.read ? '' : 'primary'} onClick={() => void toTemplate(photo, saved?.intake ?? (result.read ? newIntake(result.read, new Date().toISOString()) : null), saved)}>
                  {result.read ? 'Revisar en la plantilla' : 'Llenar a mano'}
                </button>
                {saved && <button type="button" onClick={() => back('La factura quedó en el almacén, por procesar.')}>Procesar después</button>}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (screen.kind === 'detalle') {
    return <OrderDetailView doc={screen.doc} products={products} onBack={() => back()} onReview={() => setScreen({ kind: 'revisar', doc: screen.doc })} onEdit={() => void edit(screen.doc)} onResume={() => void resume(screen.doc)} />;
  }

  return (
    <section className="card">
      <div className="row wrap">
        <h2>Pedidos de proveedores</h2>
        <label className="button-like primary">
          <Ico name="camara" /> Nuevo pedido: foto de la factura
          <input
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void startWithPhoto(f);
            }}
          />
        </label>
        <button type="button" onClick={() => setScreen({ kind: 'editar', form: emptyPurchaseForm(today()), photo: null, pending: [], warnings: [] })}>Sin foto</button>
      </div>
      <p className="muted">
        Cada pedido que llega, con su factura o boleta. Una IA pasa la foto a texto y otra lo ordena en productos; tú lo revisas y, al aplicarlo, se
        suma al inventario. La foto queda guardada con el pedido.
      </p>
      {message && <p className="ok" role="status">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <OrdersList docs={docs} onOpen={(doc) => setScreen({ kind: 'detalle', doc })} />
    </section>
  );
}

/** Lo que la lectura identificó, antes de pasarlo a la plantilla. */
function IntakeFound({ result, products }: { result: IntakeResult; products: Product[] }) {
  if (!result.read) {
    return (
      <>
        <p className="warn-text">No se pudo leer la factura con IA. Puedes llenar la plantilla mirando la foto.</p>
        {result.transcript && <Transcript text={result.transcript} />}
      </>
    );
  }
  const r = result.read;
  const preview = intakeForm(r, products, [], today());
  return (
    <>
      <h3>Lo que se identificó</h3>
      <dl className="orders-facts">
        <dt>Proveedor</dt><dd>{r.supplierName || '—'}{r.supplierRuc ? ` · RUC ${r.supplierRuc}` : ''}</dd>
        <dt>Comprobante</dt><dd>{r.number || '—'}{r.issuedOn ? ` · ${dayText(r.issuedOn)}` : ''}</dd>
        <dt>Total</dt><dd>{r.totalCents != null ? formatPEN(r.totalCents) : '—'}</dd>
        <dt>Productos</dt><dd>{r.lines.length} líneas · {preview.matched} unidas a tus productos{preview.pending.length ? ` · ${preview.pending.length} por unir` : ''}</dd>
        <dt>Leyó</dt><dd>{r.via}</dd>
      </dl>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabla con scroll en pantallas angostas (axe scrollable-region-focusable) */}
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Líneas leídas">
        <table>
          <thead><tr><th>Descripción en la factura</th><th className="num">Cantidad</th><th className="num">Importe</th></tr></thead>
          <tbody>
            {r.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.description}</td>
                <td className="num">{l.quantityText ?? l.quantity}{l.unitLabel ? ` ${l.unitLabel}` : ''}</td>
                <td className="num">{l.amountCents != null ? formatPEN(l.amountCents) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.transcript && <Transcript text={result.transcript} />}
    </>
  );
}

function Transcript({ text }: { text: string }) {
  return (
    <details className="orders-transcript">
      <summary>Ver el texto copiado de la foto</summary>
      <pre>{text}</pre>
    </details>
  );
}

/** La lista de pedidos: buscar por proveedor, RUC o número y por estado; cada fila abre el detalle. */
export function OrdersList({ docs, onOpen }: { docs: PurchaseDoc[]; onOpen: (d: PurchaseDoc) => void }) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState<PurchaseDocStatus | 'todos'>('todos');
  if (docs.length === 0) return <p className="muted">Todavía no hay pedidos. Toma la foto de la próxima factura que llegue.</p>;
  const list = filterPurchaseDocs(docs, { text, status });
  const byId = new Map(list.map((d) => [d.id, d]));
  const rows = orderRows(list);
  const sum = orderSummary(docs);
  const inbox = inboxPending(docs);
  return (
    <>
      <p className="muted" role="status">
        {sum.count} {sum.count === 1 ? 'pedido' : 'pedidos'} · {inbox ? <strong>{inbox === 1 ? '1 factura por procesar' : `${inbox} facturas por procesar`}</strong> : sum.waiting} · Ingresado al inventario: <strong>{formatPEN(sum.appliedCents)}</strong>
      </p>
      <div className="row wrap">
        <label className="field">Buscar <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Proveedor, RUC o F001-123" /></label>
        <label className="field">
          Estado{' '}
          <select value={status} onChange={(e) => setStatus(e.target.value as PurchaseDocStatus | 'todos')}>
            <option value="todos">Todos</option>
            {(Object.keys(PURCHASE_STATUS_LABELS) as PurchaseDocStatus[]).map((k) => <option key={k} value={k}>{PURCHASE_STATUS_LABELS[k]}</option>)}
          </select>
        </label>
      </div>
      {rows.length === 0 ? (
        <p className="muted">Ningún pedido coincide con la búsqueda.</p>
      ) : (
        <ul className="orders-list">
          {rows.map((r) => {
            const st = inboxState(byId.get(r.id)!);
            return (
            <li key={r.id}>
              <button type="button" className="orders-row" onClick={() => onOpen(byId.get(r.id)!)}>
                <span className="orders-row-main">
                  <strong>{r.supplier}</strong>
                  <span className="muted">{r.reference} · {dayText(r.day)} · {r.items} {r.items === 1 ? 'producto' : 'productos'}{r.hasPhoto ? ' · con foto' : ''}</span>
                </span>
                <span className="orders-row-side">
                  <strong>{formatPEN(r.totalCents)}</strong>
                  <span className={r.status === 'borrador' ? 'badge warn' : r.status === 'anulado' ? 'badge err' : 'badge'}>{st.label}</span>
                </span>
              </button>
            </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** El detalle de un pedido: foto, datos, productos y qué se puede hacer según su estado. */
function OrderDetailView({ doc, products, onBack, onReview, onEdit, onResume }: { doc: PurchaseDoc; products: Product[]; onBack: () => void; onReview: () => void; onEdit: () => void; onResume: () => void }) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let alive = true;
    if (doc.hasPhoto) repo.getPurchaseDocPhoto(doc.id).then((p) => alive && setPhoto(p));
    return () => {
      alive = false;
    };
  }, [doc.id, doc.hasPhoto]);
  const d = orderDetail(doc, products);
  return (
    <section className="card">
      <div className="row wrap">
        <button type="button" onClick={onBack}><Ico name="atras" /> Volver a los pedidos</button>
        <h2>{d.title}</h2>
      </div>
      <div className="purchase-editor">
        <div className="purchase-photo">
          {photo ? (
            <>
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- zona con scroll: con teclado también se tiene que poder recorrer la foto (axe scrollable-region-focusable) */}
              <div className="purchase-photo-frame" tabIndex={0} role="region" aria-label="Foto del pedido">
                <img src={photo} alt={`Foto de ${d.title}`} style={{ width: zoom ? '200%' : '100%' }} />
              </div>
              <div className="row wrap">
                <button type="button" onClick={() => setZoom((z) => !z)}>{zoom ? 'Ver completa' : 'Acercar'}</button>
                <a className="button-like" href={photo} download={`${d.title.replace(/\s+/g, '-')}.jpg`}><Ico name="descargar" /> Descargar la foto</a>
              </div>
            </>
          ) : (
            <p className="muted purchase-photo-empty">{doc.hasPhoto ? 'Cargando la foto…' : 'Este pedido no tiene foto.'}</p>
          )}
        </div>
        <div className="purchase-form">
          <dl className="orders-facts">
            {d.facts.map((f) => (
              <div key={f.label} className="orders-fact"><dt>{f.label}</dt><dd>{f.value}</dd></div>
            ))}
          </dl>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabla con scroll en pantallas angostas (axe scrollable-region-focusable) */}
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Productos del pedido">
            <table>
              <thead><tr><th>Producto</th><th className="num">Cantidad</th><th className="num">Importe</th><th className="num">Stock hoy</th></tr></thead>
              <tbody>
                {d.lines.map((l, i) => (
                  <tr key={`${l.productId}-${i}`}>
                    <td>{l.name}</td>
                    <td className="num">{l.quantity} {l.unit}</td>
                    <td className="num">{formatPEN(l.amountCents)}</td>
                    <td className="num">{l.stockNow ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.lines.length === 0 && <p className="muted">Este pedido todavía no tiene productos.</p>}
          {doc.intake && doc.status === 'borrador' && <p className="muted">Almacén: {inboxState(doc).label}. Leída por {doc.intake.read.via}.</p>}
          <div className="row wrap">
            {doc.intake && doc.status === 'borrador' && <button type="button" className="primary" onClick={onResume}>{inboxState(doc).processed ? 'Seguir producto a producto' : 'Procesar producto a producto'}</button>}
            {doc.status === 'borrador' && <button type="button" className={doc.intake ? '' : 'primary'} disabled={doc.lines.length === 0} onClick={onReview}>Revisar y sumar al inventario</button>}
            {doc.status === 'borrador' && <button type="button" onClick={onEdit}>Editar</button>}
            {doc.status !== 'borrador' && <button type="button" onClick={onReview}>Ver la revisión{doc.status === 'aplicado' ? ' o anular' : ''}</button>}
          </div>
        </div>
      </div>
    </section>
  );
}
