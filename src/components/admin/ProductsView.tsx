import { useEffect, useMemo, useState } from 'react';
import { countAdjustment } from '../../domain/inventory';
import { needsRestock } from '../../domain/restock';
import { isValidQty, parseQty } from '../../domain/scale';
import { formatPEN, parsePEN } from '../../domain/money';
import type { PriceChange, Product } from '../../domain/types';
import { repo } from '../../data';
import { BulkPrices } from './BulkPrices';
import { ScheduledPrices } from './ScheduledPrices';
import { PriceChangesReport } from './PriceChangesReport';
import { parseAltCodes, productCodes } from '../../domain/productCodes';
import type { Supplier } from '../../domain/suppliers';
import { parseTiers, tiersSummary, tiersText } from '../../domain/wholesale';
import { comboSummary, comboText, parseComboText } from '../../domain/combos';
import { lowMarginProducts, MARGIN_ALERT_LABEL, priceForMargin, type MarginRow } from '../../domain/margin';
import { useSettings } from '../../settings/SettingsContext';
import { priceList, priceListCount, priceListTitle } from '../../domain/priceList';
import { localDayKey } from '../../domain/closing';
import { printElement } from '../../print/printElement';
import { PriceListSheet } from './PriceListSheet';
import { CatalogReview } from './CatalogReview';
import { catalogFileName, catalogToCsv } from '../../domain/catalogExport';
import { downloadText } from '../../export/download';
import { productsAccess, type ProductsAccess } from '../../domain/access';
import { useSubject } from '../../session/SessionContext';
import { ProductPhotoField, type PhotoDraft } from './ProductPhotoField';

interface Form {
  id: string;
  barcode: string;
  altCodes: string;
  name: string;
  category: string;
  price: string;
  cost: string;
  stock: string;
  minStock: string;
  unit: 'und' | 'kg';
  plu: string;
  supplierId: string;
  wholesale: string;
  combo: string; // partes de un combo: "código x cantidad, …" (bloque 68)
  active: boolean;
}

const empty: Form = { id: '', barcode: '', altCodes: '', name: '', category: '', price: '', cost: '', stock: '', minStock: '', unit: 'und', plu: '', supplierId: '', wholesale: '', combo: '', active: true };
const toForm = (p: Product, products: Product[]): Form => ({
  id: p.id,
  barcode: p.barcode,
  altCodes: (p.altBarcodes ?? []).join(', '),
  name: p.name,
  category: p.category ?? '',
  price: (p.priceCents / 100).toFixed(2),
  cost: p.costCents != null ? (p.costCents / 100).toFixed(2) : '',
  stock: '',
  minStock: p.minStock ? String(p.minStock) : '',
  unit: p.unit,
  plu: p.plu ?? '',
  supplierId: p.supplierId ?? '',
  wholesale: tiersText(p.wholesale),
  combo: comboText(p.combo, products),
  active: p.active,
});
const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });

export function ProductsView({ user }: { user: string }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [form, setForm] = useState<Form>(empty);
  const [photo, setPhoto] = useState<PhotoDraft>({ value: null, changed: false });
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [onlyLowMargin, setOnlyLowMargin] = useState(false);
  const { settings } = useSettings();
  const [history, setHistory] = useState<{ productId: string; changes: PriceChange[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Qué partes puede usar (bloque 109): editar, precios, stock, importar e ingresos.
  const access = productsAccess(useSubject());
  // Sin «cambiar precios» el precio de un producto ya creado no se toca aquí.
  const priceLocked = !!form.id && !access.prices;
  const reload = () => repo.listProducts().then(setProducts);
  useEffect(() => {
    reload();
    repo.listSuppliers().then(setSuppliers);
  }, []);

  const categories = useMemo(() => [...new Set(products.map((p) => p.category).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'es')), [products]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const priceCents = parsePEN(form.price);
    const costCents = form.cost.trim() ? parsePEN(form.cost) : undefined;
    if (!form.barcode.trim() || !form.name.trim() || priceCents == null) return setError('Completa código, nombre y un precio válido');
    if (costCents === null) return setError('Costo inválido');
    const stock = form.stock.trim() && !form.combo.trim() ? parseQty(form.stock) : 0;
    if (!form.id && stock !== 0 && !isValidQty(stock, form.unit)) return setError('Stock inicial inválido');
    const minStock = form.minStock.trim() ? Number(form.minStock) : 0;
    if (!Number.isInteger(minStock) || minStock < 0) return setError('Stock mínimo inválido');
    const tiers = parseTiers(form.wholesale);
    if ('error' in tiers) return setError(tiers.error);
    const combo = parseComboText(form.combo, products);
    if ('error' in combo) return setError(combo.error);
    try {
      const saved = await repo.saveProduct(
        {
          ...(form.id ? { id: form.id } : { stock }),
          barcode: form.barcode,
          altBarcodes: parseAltCodes(form.altCodes),
          name: form.name,
          category: form.category,
          priceCents,
          ...(costCents != null ? { costCents } : {}),
          unit: form.unit,
          ...(form.unit === 'kg' && form.plu.trim() ? { plu: form.plu.trim() } : {}),
          supplierId: form.supplierId,
          wholesale: tiers.tiers,
          combo: combo.items,
          active: form.active,
          minStock,
        },
        user,
      );
      let photoError = '';
      if (photo.changed) {
        try {
          await repo.setProductPhoto(saved.id, photo.value, user);
        } catch (err) {
          photoError = ` (la foto no se guardó: ${(err as Error).message})`;
        }
      }
      setNotice(`${form.id ? 'Actualizado' : 'Creado'}: ${saved.name}${photoError}`);
      setForm(empty);
      setPhoto({ value: null, changed: false });
      if (history?.productId === saved.id) showHistory(saved.id);
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function toggleActive(p: Product) {
    if (p.active && !confirm(`¿Desactivar "${p.name}"? Ya no se podrá vender, pero su historial se conserva.`)) return;
    await repo.saveProduct({ ...p, active: !p.active }, user);
    reload();
  }

  async function showHistory(productId: string) {
    setHistory({ productId, changes: await repo.listPriceChanges(productId) });
  }

  async function receive(p: Product) {
    const raw = prompt(`Ingreso de mercadería: ¿cuánto${p.unit === 'kg' ? 's kg' : 'as unidades'} de "${p.name}" llegaron?`);
    if (!raw) return;
    const q = parseQty(raw);
    if (!isValidQty(q, p.unit)) return alert('Cantidad inválida');
    await repo.addStockMovement({ productId: p.id, type: 'purchase', quantity: q, user, note: 'Ingreso de mercadería' });
    reload();
  }

  async function adjust(p: Product) {
    const raw = prompt(`Conteo físico de "${p.name}" (stock actual en sistema: ${p.stock}):`);
    if (raw == null || raw === '') return;
    const reason = prompt('Motivo del ajuste (conteo, merma, vencido…):') ?? '';
    const r = countAdjustment(p.stock, parseQty(raw), reason, p.unit);
    if ('error' in r) return alert(r.error);
    await repo.addStockMovement({ productId: p.id, type: 'adjustment', quantity: r.diff, user, note: reason.trim() });
    reload();
  }

  const q = filter.trim().toLowerCase();
  const lowMargin = new Map(lowMarginProducts(products, settings.minMarginPct).map((r) => [r.productId, r]));
  const shown = products.filter(
    (p) => (showInactive || p.active) && (!onlyLowMargin || lowMargin.has(p.id)) && (!category || p.category === category) && (!q || p.name.toLowerCase().includes(q) || productCodes(p).some((c) => c.includes(q))),
  );

  return (
    <section>
      {access.prices && <BulkPrices products={products} suppliers={suppliers} categories={categories} user={user} onDone={(msg) => { setNotice(msg); reload(); }} />}
      {access.prices && <ScheduledPrices products={products} user={user} onDone={(msg) => { setNotice(msg); reload(); }} />}
      <PriceChangesReport products={products} />
      <CatalogReview products={products} onPick={(p) => { setFilter(p.barcode); setCategory(''); setOnlyLowMargin(false); }} />
      {access.edit && <form className="product-form" onSubmit={save}>
        <h2>{form.id ? 'Editar producto' : 'Nuevo producto'}</h2>
        <input aria-label="Código de barras (escanéalo aquí)" placeholder="Código de barras (escanéalo aquí)" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
        <input
          aria-label="Otros códigos del mismo producto (opcional, separados por comas)"
          placeholder="Otros códigos del mismo producto (opcional, separados por comas)"
          value={form.altCodes}
          onChange={(e) => setForm({ ...form, altCodes: e.target.value })}
        />
        <input aria-label="Nombre" placeholder="Nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <ProductPhotoField draft={photo} onChange={setPhoto} />
        <input list="categories" aria-label="Categoría (opcional)" placeholder="Categoría (opcional)" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
        <datalist id="categories">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        {suppliers.length > 0 && (
          <select aria-label="Proveedor habitual" value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
            <option value="">Proveedor habitual: ninguno</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
        )}
        <div className="row">
          <select aria-label="Unidad" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value as 'und' | 'kg' })}>
            <option value="und">Por unidad</option>
            <option value="kg">A granel (kg)</option>
          </select>
          <input inputMode="decimal" aria-label="Precio con IGV" disabled={priceLocked} title={priceLocked ? 'No tienes permiso para cambiar precios' : undefined} placeholder={form.unit === 'kg' ? 'Precio por kg con IGV (S/)' : 'Precio con IGV (S/)'} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          <input inputMode="decimal" aria-label="Costo" placeholder="Costo (opcional)" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
        </div>
        <input
          aria-label="Precio por mayor (opcional)"
          disabled={priceLocked}
          placeholder={form.unit === 'kg' ? 'Precio por mayor (opcional): 5 a 4.00 = desde 5 kg a S/ 4.00 el kg' : 'Precio por mayor (opcional): 12 a 4.20; 24 a 4.00'}
          value={form.wholesale}
          onChange={(e) => setForm({ ...form, wholesale: e.target.value })}
        />
        {form.unit === 'und' && (
          <input
            aria-label="Combo (opcional)"
            placeholder="Combo (opcional): código x cantidad de cada parte, por ejemplo 7750001 x 1, 7750002 x 2"
            value={form.combo}
            onChange={(e) => setForm({ ...form, combo: e.target.value })}
          />
        )}
        {form.unit === 'kg' && (
          <input inputMode="numeric" aria-label="Código de balanza (PLU)" placeholder="Código de balanza / PLU (opcional, 4 a 6 dígitos)" value={form.plu} onChange={(e) => setForm({ ...form, plu: e.target.value })} />
        )}
        <div className="row">
          {!form.id && !form.combo.trim() && <input inputMode="decimal" aria-label="Stock inicial" placeholder={form.unit === 'kg' ? 'Stock inicial (kg)' : 'Stock inicial'} value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />}
          <input inputMode="numeric" aria-label="Stock mínimo" placeholder="Stock mínimo (aviso de reposición)" value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} />
        </div>
        {form.id && (
          <label className="check">
            <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Activo (se puede vender)
          </label>
        )}
        {form.id && <small className="muted">El stock no se edita aquí: usa Ingreso o Ajuste para que quede en el kardex.</small>}
        {error && <p className="error">{error}</p>}
        {notice && !error && <p className="ok">{notice}</p>}
        <div className="row end">
          {form.id && (
            <button type="button" onClick={() => { setForm(empty); setPhoto({ value: null, changed: false }); }}>
              Cancelar
            </button>
          )}
          <button className="primary" type="submit">
            Guardar
          </button>
        </div>
      </form>}

      <div className="row filters">
        <input aria-label="Buscar por nombre o código" placeholder="Buscar por nombre o código" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoría">
          <option value="">Todas las categorías</option>
          {categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Inactivos
        </label>
        <label className="check">
          <input type="checkbox" checked={onlyLowMargin} onChange={(e) => setOnlyLowMargin(e.target.checked)} /> Margen bajo
        </label>
        <button
          type="button"
          title="Imprime o guarda en PDF los precios de los productos activos, de la categoría elegida o de todas"
          onClick={() => {
            const sections = priceList(products, { category: category.trim() || undefined });
            if (!priceListCount(sections)) return alert('No hay productos activos en esa categoría.');
            const title = priceListTitle(category.trim(), localDayKey(new Date().toISOString()));
            printElement(<PriceListSheet sections={sections} title={title} businessName={settings.businessName || 'Mi Tienda'} />, { pageCss: 'size: A4; margin: 12mm;' });
          }}
        >
          🖨 Lista de precios
        </button>
        <button
          type="button"
          disabled={!products.length}
          title="Baja todos los productos (también los inactivos) en un CSV que abre Excel; las primeras columnas son las de la importación"
          onClick={() => downloadText(catalogFileName(localDayKey(new Date().toISOString())), catalogToCsv(products, suppliers))}
        >
          Exportar catálogo
        </button>
      </div>
      {lowMargin.size > 0 && (
        <p className="backup-reminder">
          {lowMargin.size === 1 ? '1 producto tiene' : `${lowMargin.size} productos tienen`} margen bajo
          {settings.minMarginPct != null ? ` (menos de ${settings.minMarginPct}% o a pérdida)` : ' (se venden a pérdida o sin ganancia)'}.
          {!onlyLowMargin && <> <button type="button" className="link" onClick={() => setOnlyLowMargin(true)}>Ver solo esos</button></>}
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>Producto</th>
            <th>Precio</th>
            <th>Stock</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <ProductRow
              access={access}
              key={p.id}
              p={p}
              products={products}
              lowMargin={lowMargin.get(p.id)}
              minMarginPct={settings.minMarginPct}
              history={history?.productId === p.id ? history.changes : null}
              onEdit={() => {
                setForm(toForm(p, products));
                setPhoto({ value: null, changed: false, forId: p.id });
                repo.getProductPhoto(p.id).then((value) => setPhoto((d) => (d.forId === p.id && !d.changed ? { ...d, value } : d)));
                setNotice(null);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onHistory={() => (history?.productId === p.id ? setHistory(null) : showHistory(p.id))}
              onToggle={() => toggleActive(p)}
              onReceive={() => receive(p)}
              onAdjust={() => adjust(p)}
            />
          ))}
          {shown.length === 0 && (
            <tr>
              <td colSpan={4} className="muted">Sin productos con ese filtro.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function ProductRow(props: { access: ProductsAccess; p: Product; products: Product[]; lowMargin?: MarginRow; minMarginPct: number | null; history: PriceChange[] | null; onEdit: () => void; onHistory: () => void; onToggle: () => void; onReceive: () => void; onAdjust: () => void }) {
  const { p, history } = props;
  const margin = p.costCents != null && p.priceCents > 0 ? Math.round(((p.priceCents - p.costCents) / p.priceCents) * 100) : null;
  return (
    <>
      <tr className={[p.stock < 0 ? 'warn' : '', p.active ? '' : 'inactive'].join(' ')}>
        <td>
          {p.name} {!p.active && <small className="badge">inactivo</small>}
          <br />
          <small className="muted">
            {p.barcode}
            {p.altBarcodes?.length ? ` (+ ${p.altBarcodes.join(', ')})` : ''}
            {p.category ? ` · ${p.category}` : ''}
            {p.unit === 'kg' ? ` · por kg${p.plu ? ' · PLU ' + p.plu : ''}` : ''}
            {p.wholesale?.length ? ` · por mayor ${tiersSummary(p.wholesale, p.unit)}` : ''}
            {p.combo?.length ? ` · combo: ${comboSummary(p.combo, props.products)}` : ''}
          </small>
        </td>
        <td>
          {formatPEN(p.priceCents)}
          {margin != null && (
            <>
              <br />
              <small className="muted">margen {margin}%</small>
            </>
          )}
          {props.lowMargin && (
            <>
              <br />
              <small className="badge warn" title={`Costo ${formatPEN(props.lowMargin.costCents)}`}>{MARGIN_ALERT_LABEL[props.lowMargin.alert]}</small>
              {props.minMarginPct != null && (
                <small className="muted"> para {props.minMarginPct}%: {formatPEN(priceForMargin(props.lowMargin.costCents, props.minMarginPct))}</small>
              )}
            </>
          )}
        </td>
        <td>
          {p.stock}{p.unit === 'kg' ? ' kg' : ''}
          {p.combo?.length ? <><br /><small className="muted">alcanza con sus partes</small></> : null}
          {needsRestock(p) && <small className="badge warn">reponer</small>}
          {p.minStock > 0 && <><br /><small className="muted">mín. {p.minStock}</small></>}
        </td>
        <td className="actions">
          {props.access.edit && <button type="button" onClick={props.onEdit}>Editar</button>}
          <button type="button" onClick={props.onHistory}>Precios</button>
          {props.access.receive && p.active && !p.combo?.length && <button type="button" onClick={props.onReceive}>+ Ingreso</button>}
          {props.access.stock && p.active && !p.combo?.length && <button type="button" onClick={props.onAdjust}>Ajuste</button>}
          {props.access.edit && <button type="button" onClick={props.onToggle}>{p.active ? 'Desactivar' : 'Activar'}</button>}
        </td>
      </tr>
      {history && (
        <tr>
          <td colSpan={4}>
            {history.length === 0 ? (
              <small className="muted">Sin cambios de precio registrados.</small>
            ) : (
              <ul className="plain">
                {history.map((c) => (
                  <li key={c.id}>
                    <small>
                      {when(c.createdAt)} · {formatPEN(c.oldPriceCents)} → <strong>{formatPEN(c.newPriceCents)}</strong> · {c.user}
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
