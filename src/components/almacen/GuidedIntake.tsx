/**
 * Bloque 258: la factura leída pasa al inventario producto por producto, 2 a la vez. Cada producto muestra lo leído y
 * luego cada dato del inventario con lo que propone la IA: el check verde lo confirma, el lápiz mostaza lo corrige y
 * las flechas van al campo anterior o siguiente. En el resumen, «Registrar en BD» guarda ese producto en el pedido (en la
 * base de datos) y «Borrar registro» lo quita si luego se ve un error. Al final, «Revisar y sumar al inventario» abre la
 * revisión de siempre (costos y stock en un solo paso, sin duplicar). Lógica: `domain/guidedIntake.ts`.
 *
 * Bloque 262: la factura ya está guardada en el almacén con su lectura (`PurchaseIntake`); cada registro u omisión
 * se anota en ella, así se puede dejar a medias y seguir otro día. Cada línea muestra hasta 3 productos parecidos
 * (`invoiceSuggest.ts`) para elegir con un toque.
 */
import { useMemo, useState } from 'react';
import { repo } from '../../data';
import {
  GUIDED_FIELD_LABELS,
  GUIDED_FIELDS,
  confirmField,
  currentField,
  editField,
  guidedItems,
  guidedPage,
  guidedProgress,
  itemSummary,
  itemToLine,
  moveStep,
  pickSuggestion,
  resumeGuided,
  type GuidedField,
  type GuidedItem,
} from '../../domain/guidedIntake';
import { markIntakeLine, type IntakeLineState, type IntakeMemory, type PurchaseIntake } from '../../domain/invoiceInbox';
import { buildPurchaseDraft, formFromDoc, type PurchaseForm, type PurchaseFormLine } from '../../domain/purchaseDraft';
import type { PurchaseDoc } from '../../domain/purchaseDocs';
import { productLabel } from '../../domain/productProfile';
import { formatPEN, parsePEN } from '../../domain/money';
import { foldText as fold } from '../../domain/search';
import type { Product } from '../../domain/types';
import { Ico } from '../Ico';

interface Props {
  user: string;
  intake: PurchaseIntake;
  /** El borrador del almacén donde se va guardando (null si todavía no se guardó). */
  initialDoc: PurchaseDoc | null;
  /** La plantilla con los datos de la factura (proveedor, número, totales); sus líneas las arma este flujo. */
  header: PurchaseForm;
  photo: string | null;
  products: Product[];
  /** Lo que se eligió en facturas anteriores. */
  memory?: IntakeMemory;
  onReview: (doc: PurchaseDoc) => void;
  onTemplate: (doc: PurchaseDoc | null) => void;
  onBack: (text?: string) => void;
}

export function GuidedIntake({ user, intake: initialIntake, initialDoc, header, photo, products, memory, onReview, onTemplate, onBack }: Props) {
  const read = initialIntake.read;
  const [start] = useState(() => {
    const base = guidedItems(read, products, { memory, supplierCodes: memory?.supplierCodes });
    if (!initialDoc) return { items: base, lines: new Map<number, PurchaseFormLine>(), extra: [] as PurchaseFormLine[] };
    return resumeGuided(base, initialIntake.done, formFromDoc(initialDoc, products).lines);
  });
  const [items, setItems] = useState<GuidedItem[]>(start.items);
  const [page, setPage] = useState(() => Math.max(0, Math.floor(Math.max(0, start.items.findIndex((i) => i.state === 'revisando')) / 2)));
  const [doc, setDoc] = useState<PurchaseDoc | null>(initialDoc);
  const [intake, setIntake] = useState<PurchaseIntake>(initialIntake);
  /** Línea del pedido de cada producto registrado, por índice de la factura. */
  const [lines, setLines] = useState<Map<number, PurchaseFormLine>>(start.lines);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const view = guidedPage(items, page);
  const progress = guidedProgress(items);
  const update = (next: GuidedItem) => setItems((all) => all.map((i) => (i.index === next.index ? next : i)));

  /** Guarda el pedido con las líneas registradas y lo hecho en la lectura (lo crea con la foto la primera vez). */
  async function savePedido(nextLines: Map<number, PurchaseFormLine>, nextIntake: PurchaseIntake): Promise<PurchaseDoc> {
    const ordered = [...[...nextLines.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l), ...start.extra];
    const built = buildPurchaseDraft({ ...header, ...(doc ? { id: doc.id } : {}), lines: ordered });
    if ('error' in built) throw new Error(built.error);
    const saved = await repo.savePurchaseDraft({ ...built.input, intake: nextIntake }, user);
    if (!doc && photo) await repo.setPurchaseDocPhoto(saved.id, photo, user);
    setDoc(saved);
    setIntake(nextIntake);
    return saved;
  }

  /** Omitir o volver a revisar una línea: también queda anotado en el almacén. */
  async function mark(item: GuidedItem, state: IntakeLineState | null) {
    setBusy(true);
    setError(null);
    try {
      await savePedido(lines, markIntakeLine(intake, item.index, state));
      update({ ...item, state: state === 'omitido' ? 'omitido' : 'revisando' });
    } catch (e) {
      setError((e as Error).message || 'No se pudo guardar');
    } finally {
      setBusy(false);
    }
  }

  async function register(item: GuidedItem) {
    const r = itemToLine(item, products);
    if ('error' in r) return setError(r.error);
    setBusy(true);
    setError(null);
    try {
      const next = new Map(lines).set(item.index, r.line);
      await savePedido(next, markIntakeLine(intake, item.index, 'registrado', r.line.productId));
      setLines(next);
      update({ ...item, state: 'registrado' });
    } catch (e) {
      setError((e as Error).message || 'No se pudo guardar');
    } finally {
      setBusy(false);
    }
  }

  async function unregister(item: GuidedItem) {
    setBusy(true);
    setError(null);
    try {
      const next = new Map(lines);
      next.delete(item.index);
      await savePedido(next, markIntakeLine(intake, item.index, null));
      setLines(next);
      update({ ...item, state: 'revisando' });
    } catch (e) {
      setError((e as Error).message || 'No se pudo borrar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card guided" aria-labelledby="guided-title">
      <div className="row wrap">
        <button type="button" onClick={() => onBack(doc ? 'La factura quedó en el almacén con lo registrado: puedes seguir cuando quieras.' : undefined)}>
          <Ico name="atras" /> Volver a los pedidos
        </button>
        <h2 id="guided-title">Pasar al inventario</h2>
      </div>
      <p className="muted">
        {read.supplierName ?? 'Proveedor sin leer'}{read.number ? ` · ${read.number}` : ''} · {items.length} producto{items.length === 1 ? '' : 's'} leído{items.length === 1 ? '' : 's'} ·{' '}
        <strong>{progress.registered} registrado{progress.registered === 1 ? '' : 's'}</strong>
        {progress.skipped ? ` · ${progress.skipped} omitido${progress.skipped === 1 ? '' : 's'}` : ''}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="guided-grid">
        {view.items.map((item) => (
          <GuidedCard
            key={item.index}
            item={item}
            products={products}
            busy={busy}
            onChange={update}
            onRegister={() => void register(item)}
            onUnregister={() => void unregister(item)}
            onSkip={(skip) => void mark(item, skip ? 'omitido' : null)}
          />
        ))}
      </div>
      <nav className="row wrap guided-pages" aria-label="Productos de la factura">
        <button type="button" disabled={view.page === 0} onClick={() => setPage(view.page - 1)}>
          <Ico name="anterior" /> Productos anteriores
        </button>
        <span className="muted">Productos {view.page * 2 + 1}–{view.page * 2 + view.items.length} de {items.length}</span>
        <button type="button" disabled={view.page >= view.pages - 1} onClick={() => setPage(view.page + 1)}>
          Siguientes productos <Ico name="siguiente" />
        </button>
      </nav>
      <div className="row wrap end">
        <button type="button" className="link" onClick={() => onTemplate(doc)}>Ver todo en la plantilla</button>
        <button type="button" className="primary" disabled={!doc || progress.registered === 0 || busy} onClick={() => doc && onReview(doc)}>
          Revisar y sumar al inventario ({progress.registered})
        </button>
      </div>
    </section>
  );
}

function GuidedCard({ item, products, busy, onChange, onRegister, onUnregister, onSkip }: {
  item: GuidedItem;
  products: Product[];
  busy: boolean;
  onChange: (i: GuidedItem) => void;
  onRegister: () => void;
  onUnregister: () => void;
  onSkip: (skip: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = currentField(item);
  const titleId = `guided-${item.index}`;
  const apply = (r: { item: GuidedItem } | { error: string }) => {
    if ('error' in r) return setProblem(r.error);
    setProblem(null);
    setEditing(false);
    onChange(r.item);
  };

  return (
    <article className={`guided-card${item.state === 'registrado' ? ' done' : item.state === 'omitido' ? ' skipped' : ''}`} aria-labelledby={titleId}>
      <div className="guided-read">
        <small className="muted">1. Lo leído en la factura</small>
        <strong id={titleId}>{item.read.description}</strong>
        <span className="muted">
          Cantidad «{item.read.quantity}»{item.read.unit ? ` ${item.read.unit}` : ''}{item.read.amount ? ` · importe ${item.read.amount}` : ''}{item.free ? ' · bonificación' : ''}
        </span>
      </div>

      {item.state === 'registrado' ? (
        <div className="guided-registered" role="status">
          <p><Ico name="check" /> Registrado en el pedido.</p>
          <Summary item={item} products={products} />
          <button type="button" className="danger" disabled={busy} onClick={onUnregister}>
            <Ico name="papelera" /> Borrar registro
          </button>
        </div>
      ) : item.state === 'omitido' ? (
        <div className="guided-registered">
          <p className="muted">Omitido: no entra al inventario.</p>
          <button type="button" disabled={busy} onClick={() => onSkip(false)}>Revisar otra vez</button>
        </div>
      ) : field ? (
        <div className="guided-field">
          <ol className="guided-steps" aria-label="Datos del producto">
            {GUIDED_FIELDS.map((id, n) => (
              <li key={id} className={`${n === item.step ? 'actual' : ''} ${item.fields[n].status}`} aria-current={n === item.step ? 'step' : undefined}>
                <span className="sr-only">{GUIDED_FIELD_LABELS[id]}: {item.fields[n].status}</span>
              </li>
            ))}
          </ol>
          <small className="muted">2. Dato {item.step + 1} de {GUIDED_FIELDS.length}</small>
          <p className="guided-label">{GUIDED_FIELD_LABELS[field.id]}</p>
          {editing ? (
            <FieldEditor field={field} products={products} onSave={(v) => apply(editField(item, field.id, v, products))} onCancel={() => { setEditing(false); setProblem(null); }} />
          ) : (
            <>
              <p className="guided-value">
                <FieldValue field={field} products={products} />
                {field.status !== 'sugerido' && <span className={`badge ${field.status === 'editado' ? 'warn' : ''}`}>{field.status === 'editado' ? 'corregido' : 'confirmado'}</span>}
              </p>
              {field.note && <p className="muted guided-note">{field.status === 'editado' ? `La IA propuso: ${shown(field.id, field.suggested, products)}` : `Propuesto por la IA: ${field.note}`}</p>}
              {field.id === 'producto' && <Suggestions item={item} products={products} onPick={(id) => apply(pickSuggestion(item, id, products))} />}
            </>
          )}
          {problem && <p className="error" role="alert">{problem}</p>}
          {!editing && (
            <div className="guided-actions">
              <button type="button" className="icon-btn" aria-label="Dato anterior" title="Dato anterior" disabled={item.step === 0} onClick={() => onChange(moveStep(item, -1))}>
                <Ico name="anterior" />
              </button>
              <button type="button" className="icon-btn guided-edit" aria-label={`Corregir: ${GUIDED_FIELD_LABELS[field.id]}`} title="Corregir" onClick={() => setEditing(true)}>
                <Ico name="lapiz" />
              </button>
              <button type="button" className="icon-btn guided-ok" aria-label={`Es correcto: ${GUIDED_FIELD_LABELS[field.id]}`} title="Es correcto" onClick={() => apply(confirmField(item, field.id, products))}>
                <Ico name="check" />
              </button>
              <button type="button" className="icon-btn" aria-label="Dato siguiente" title="Dato siguiente" onClick={() => onChange(moveStep(item, 1))}>
                <Ico name="siguiente" />
              </button>
            </div>
          )}
          {item.step === 0 && !editing && (
            <button type="button" className="link" disabled={busy} onClick={() => onSkip(true)}>Omitir esta línea (no es un producto o no entra)</button>
          )}
        </div>
      ) : (
        <div className="guided-summary">
          <small className="muted">3. Resumen de lo que se registra</small>
          <Summary item={item} products={products} />
          {problem && <p className="error" role="alert">{problem}</p>}
          <div className="row wrap">
            <button type="button" onClick={() => onChange(moveStep(item, -1))}>
              <Ico name="anterior" /> Volver a editar
            </button>
            <button type="button" className="primary" disabled={busy} onClick={onRegister}>
              Registrar en BD
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

/** Bloque 262: productos parecidos a la línea, para elegir con un toque. */
function Suggestions({ item, products, onPick }: { item: GuidedItem; products: Product[]; onPick: (productId: string) => void }) {
  const current = item.fields[0].value;
  const list = item.suggestions.filter((s) => s.productId !== current);
  if (!list.length) return null;
  const byId = new Map(products.map((p) => [p.id, p]));
  return (
    <div className="guided-suggest">
      <p className="muted">{current ? '¿O es alguno de estos?' : '¿Es alguno de estos?'}</p>
      <ul>
        {list.map((s) => {
          const p = byId.get(s.productId);
          if (!p) return null;
          return (
            <li key={s.productId}>
              <button type="button" className="chip" onClick={() => onPick(s.productId)}>
                <strong>{productLabel(p)}</strong>
                <span className="muted"> · {Math.round(s.score * 100)} % · {s.reasons.join(', ')}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Summary({ item, products }: { item: GuidedItem; products: Product[] }) {
  return (
    <dl className="guided-dl">
      {itemSummary(item, products).map((s) => (
        <div key={s.label}>
          <dt>{s.label}</dt>
          <dd>
            {s.value}
            {s.status === 'sugerido' && <span className="badge warn">sin revisar</span>}
            {s.status === 'editado' && <span className="badge">corregido</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function shown(id: GuidedField['id'], value: string, products: Product[]): string {
  if (id === 'producto') {
    const p = products.find((x) => x.id === value);
    return p ? productLabel(p) : 'ninguno';
  }
  if (id === 'costo') {
    const c = parsePEN(value);
    return c == null ? value || '—' : formatPEN(c);
  }
  return value || '—';
}

function FieldValue({ field, products }: { field: GuidedField; products: Product[] }) {
  const text = shown(field.id, field.value, products);
  return <strong>{field.id === 'producto' && !field.value ? 'Sin producto' : text}</strong>;
}

function FieldEditor({ field, products, onSave, onCancel }: { field: GuidedField; products: Product[]; onSave: (value: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(field.value);
  const [query, setQuery] = useState('');
  const found = useMemo(() => {
    const q = fold(query.trim());
    const all = products.filter((p) => p.active || p.id === field.value);
    return (q ? all.filter((p) => fold(productLabel(p)).includes(q) || p.barcode.includes(query.trim())) : all).slice(0, 30);
  }, [products, query, field.value]);
  const label = GUIDED_FIELD_LABELS[field.id];
  return (
    <form className="guided-editor" onSubmit={(e) => { e.preventDefault(); onSave(value); }}>
      {field.id === 'producto' ? (
        <>
          <label>
            Buscar en tu catálogo
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nombre o código" />
          </label>
          <label>
            {label}
            <select value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">Elige un producto</option>
              {found.map((p) => <option key={p.id} value={p.id}>{productLabel(p)}</option>)}
            </select>
          </label>
        </>
      ) : (
        <label>
          {label}
          <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      )}
      <div className="row wrap">
        <button type="button" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="primary">Guardar corrección</button>
      </div>
    </form>
  );
}
