import { productLabel } from '../domain/productProfile';
import { useEffect, useMemo, useState } from 'react';
import { repo } from '../data';
import { bulkOf, type BulkSale } from '../domain/bulk';
import {
  AMOUNT_SHORTCUTS, BULK_LAST_KEY, KEYPAD_LAYOUT, bulkGridProducts, bulkOptions, bulkPreview, choiceKey, keypadPress, parseLastUsed, rememberUsed,
  type BulkChoice, type BulkLastUsed, type KeypadKey, type KeypadMode,
} from '../domain/bulkCash';
import { formatPEN } from '../domain/money';
import type { Product } from '../domain/types';
import { useSettings } from '../settings/SettingsContext';
import { ProductThumb } from './ProductThumb';

/**
 * «Sin código» (bloque 151): cuadrícula con foto de los productos que se venden sin código (verduras, queso, carnes, pan…),
 * y al elegir uno, la forma de venta (peso, monto o porción) con teclado numérico grande. Funciona con el dedo en el
 * celular y con el mouse en la PC. Sin difuminado: es Caja (bloque 180).
 */
export function BulkCash({ onAdd, onClose }: { onAdd: (product: Product, sale: BulkSale) => void; onClose: () => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [last, setLast] = useState<BulkLastUsed>(() => readLast());
  const [picked, setPicked] = useState<Product | null>(null);

  useEffect(() => {
    let alive = true;
    repo.listProducts().then((p) => alive && setProducts(p));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-label="Venta sin código">
      <div className="dialog dialog-full bulk-cash">
        {picked ? (
          <BulkEntry
            product={picked}
            lastKey={last.forms[picked.id]}
            onBack={() => setPicked(null)}
            onAdd={(sale, key) => {
              const next = rememberUsed(last, picked.id, key);
              setLast(next);
              saveLast(next);
              onAdd(picked, sale);
              setPicked(null);
            }}
          />
        ) : (
          <BulkGrid products={products} recentIds={last.recent} onPick={setPicked} onClose={onClose} />
        )}
      </div>
    </div>
  );
}

/** Cuadrícula de productos sin código, con buscador; los usados hace poco salen primero. */
export function BulkGrid({ products, recentIds, onPick, onClose, initialFilter = '' }: { products: Product[]; recentIds: string[]; onPick: (p: Product) => void; onClose: () => void; initialFilter?: string }) {
  const [filter, setFilter] = useState(initialFilter);
  const shown = useMemo(() => bulkGridProducts(products, recentIds, filter), [products, recentIds, filter]);
  return (
    <>
      <div className="bulk-head">
        <h2>Sin código</h2>
        <button type="button" onClick={onClose}>Cerrar</button>
      </div>
      <input type="search" aria-label="Buscar entre los productos sin código" placeholder="Buscar (queso, apio, pan…)" value={filter} onChange={(e) => setFilter(e.target.value)} />
      {shown.length === 0 ? (
        <p className="muted">
          {products.some((p) => p.unit === 'kg' && p.active) ? `Ningún producto sin código se llama “${filter}”.` : 'Aún no hay productos a granel. Créalos en Vitrina › Productos con la unidad «A granel (kg)».'}
        </p>
      ) : (
        <ul className="bulk-grid">
          {shown.map((p) => (
            <li key={p.id}>
              <button type="button" className="bulk-tile" onClick={() => onPick(p)} aria-label={`${productLabel(p)}, ${formatPEN(p.priceCents)} el kg`}>
                <ProductThumb productId={p.id} name={productLabel(p)} />
                <span className="bulk-tile-name">{productLabel(p)}</span>
                <small>{formatPEN(p.priceCents)} / kg</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const MODE_OF: Record<BulkChoice['form'], KeypadMode> = { weight: 'kg', amount: 'money', portion: 'count' };

/** Un producto elegido: formas de venta (la última usada primero), teclado grande y lo que hay que entregar. */
export function BulkEntry({ product, lastKey, onBack, onAdd, initial }: {
  product: Product;
  lastKey?: string;
  onBack: () => void;
  onAdd: (sale: BulkSale, key: string) => void;
  initial?: { choice?: BulkChoice; typed?: string };
}) {
  const options = useMemo(() => bulkOptions(product, lastKey), [product, lastKey]);
  const [choice, setChoice] = useState<BulkChoice | undefined>(initial?.choice ?? options[0]?.choice);
  const [typed, setTyped] = useState(initial?.typed ?? '');
  const { settings } = useSettings();
  const preview = choice ? bulkPreview(product, choice, typed, settings.scale) : null;
  const mode = choice ? MODE_OF[choice.form] : 'kg';
  const press = (k: KeypadKey) => setTyped((t) => keypadPress(t, k, mode));
  const b = bulkOf(product);
  const min = b?.minAmountCents;
  const stockNote = b?.stockControl === 'none' ? 'Sin control de stock: no descuenta del inventario.' : b?.stockControl === 'approx' && choice && choice.form !== 'weight' ? 'Stock aproximado: el conteo lo corrige.' : '';

  return (
    <>
      <div className="bulk-head">
        <button type="button" onClick={onBack}>← Volver</button>
        <h2>{productLabel(product)}</h2>
        <span className="muted">{formatPEN(product.priceCents)} / kg</span>
      </div>
      {options.length === 0 && <p className="error">Este producto no tiene formas de venta. Actívalas en Vitrina › Productos.</p>}
      <div className="bulk-forms" role="group" aria-label="Forma de venta">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            className={choice && choiceKey(choice) === o.key ? 'bulk-form selected' : 'bulk-form'}
            aria-pressed={!!choice && choiceKey(choice) === o.key}
            onClick={() => {
              setChoice(o.choice);
              setTyped('');
            }}
          >
            <strong>{o.label}</strong>
            {o.detail && <small>{o.detail}</small>}
          </button>
        ))}
      </div>
      {choice && (
        <>
          <div className="bulk-display" aria-live="polite">
            <span className="bulk-typed">
              {choice.form === 'amount' ? 'S/ ' : ''}{typed || (choice.form === 'portion' ? '1' : '0')}{choice.form === 'weight' ? ' kg' : choice.form === 'portion' ? ' porción(es)' : ''}
            </span>
            <span className={preview?.error ? 'bulk-give error' : 'bulk-give'}>{preview?.text}</span>
            {preview?.weighHint && <strong className="bulk-weigh">{preview.weighHint}</strong>}
            {preview?.sale && <strong className="bulk-charge">Cobrar {formatPEN(preview.sale.totalCents)}</strong>}
            {min ? <small className="muted">Monto mínimo de venta: {formatPEN(min)}</small> : null}
            {stockNote && <small className="muted">{stockNote}</small>}
          </div>
          {choice.form === 'amount' && (
            <div className="bulk-quick" role="group" aria-label="Montos rápidos">
              {AMOUNT_SHORTCUTS.map((c) => (
                <button key={c} type="button" onClick={() => setTyped((c / 100).toFixed(2).replace(/\.00$/, ''))}>{formatPEN(c)}</button>
              ))}
            </div>
          )}
          <div className="bulk-keypad" role="group" aria-label="Teclado numérico">
            {KEYPAD_LAYOUT.filter((k) => !(k === '.' && mode === 'count')).map((k) => (
              <button key={k} type="button" aria-label={k === 'back' ? 'Borrar' : k === '.' ? 'Punto decimal' : k} onClick={() => press(k)}>
                {k === 'back' ? '⌫' : k}
              </button>
            ))}
            <button type="button" className="bulk-clear" onClick={() => press('clear')}>Borrar todo</button>
          </div>
        </>
      )}
      <div className="dialog-actions row">
        <button type="button" onClick={onBack}>Cancelar</button>
        <button type="button" className="primary big" disabled={!preview?.sale} onClick={() => preview?.sale && choice && onAdd(preview.sale, choiceKey(choice))}>
          Agregar al carrito
        </button>
      </div>
    </>
  );
}

function readLast(): BulkLastUsed {
  try {
    return parseLastUsed(window.localStorage.getItem(BULK_LAST_KEY));
  } catch {
    return { recent: [], forms: {} };
  }
}

function saveLast(l: BulkLastUsed) {
  try {
    window.localStorage.setItem(BULK_LAST_KEY, JSON.stringify(l));
  } catch {
    /* sin almacenamiento: solo se pierde el orden */
  }
}
