import { useEffect, useMemo, useState } from 'react';
import { buildBulk, bulkDraftFrom, type BulkDraft } from '../../domain/bulkDraft';
import { BulkEditor } from './BulkEditor';
import { countAdjustment } from '../../domain/inventory';
import { isValidQty, parseQty } from '../../domain/scale';
import { parsePEN } from '../../domain/money';
import { compareWithMarket, diffText, pricesByCode } from '../../domain/marketCompare';
import type { MarketPrice } from '../../domain/marketPrices';
import { MarketLine } from './MarketView';
import type { PriceChange, Product } from '../../domain/types';
import { applyQuickEdit, filterShowcase, planQuickEdit, SHOWCASE_STATUS_LABEL, type QuickEditDraft, type ShowcaseStatus } from '../../domain/showcase';
import { productPhotos, repo } from '../../data';
import { BulkPrices } from './BulkPrices';
import { SuggestedPrices } from './SuggestedPrices';
import { ScheduledPrices } from './ScheduledPrices';
import { PriceChangesReport } from './PriceChangesReport';
import { barcodeFieldEnter, findByCode, parseAltCodes } from '../../domain/productCodes';
import { scanFeedback } from '../../scanner/feedback';
import type { Supplier } from '../../domain/suppliers';
import { parseTiers, tiersText } from '../../domain/wholesale';
import { comboText, parseComboText } from '../../domain/combos';
import { lowMarginProducts } from '../../domain/margin';
import { useSettings } from '../../settings/SettingsContext';
import { priceList, priceListCount, priceListTitle } from '../../domain/priceList';
import { localDayKey } from '../../domain/closing';
import { printElement } from '../../print/printElement';
import { PriceListSheet } from './PriceListSheet';
import { CatalogReview, OPEN_REVIEW_KEY } from './CatalogReview';
import { catalogFileName, catalogToCsv } from '../../domain/catalogExport';
import { downloadText } from '../../export/download';
import { productsAccess } from '../../domain/access';
import { useSubject } from '../../session/SessionContext';
import { ProductPhotoField, type PhotoDraft } from './ProductPhotoField';
import { ProductCard } from './ProductCard';
import { ProfileFields } from './ProfileFields';
import { RegisterWays } from './RegisterWays';
import { PageHeader } from '../facturo';
import { DictationPanel } from './DictationPanel';
import type { FormDictationPatch } from '../../domain/dictationGuide';
import type { ModuleSection } from '../../domain/access';
import { EMPTY_PROFILE_TEXT, parseProfileText, productLabel, profileToText, type ProfileText } from '../../domain/productProfile';
import { Ico } from '../Ico';
import { MoreOptions } from '../MoreOptions';
import { useScanTarget } from '../../scanner/ScannerContext';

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
  bulk: BulkDraft; // formas de venta a granel (bloque 151)
  profile: ProfileText; // ficha completa (bloque 154)
  combo: string; // partes de un combo: "código x cantidad, …" (bloque 68)
  active: boolean;
}

const empty: Form = { id: '', barcode: '', altCodes: '', name: '', category: '', price: '', cost: '', stock: '', minStock: '', unit: 'und', plu: '', supplierId: '', wholesale: '', bulk: bulkDraftFrom(), profile: { ...EMPTY_PROFILE_TEXT }, combo: '', active: true };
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
  bulk: bulkDraftFrom(p),
  profile: profileToText(p),
  combo: comboText(p.combo, products),
  active: p.active,
});

export function ProductsView({ user, onGo, allowed = [] }: { user: string; onGo?: (section: ModuleSection) => void; allowed?: readonly ModuleSection[] }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [form, setForm] = useState<Form>(empty);
  // Bloque 228: precios del mercado para el producto de la ficha (si hay lecturas).
  const [market, setMarket] = useState<MarketPrice[]>([]);
  useEffect(() => {
    let alive = true;
    repo.listMarketPrices().then((m) => alive && setMarket(m), () => {});
    return () => {
      alive = false;
    };
  }, []);
  const marketByCode = useMemo(() => pricesByCode(market), [market]);
  const [photo, setPhoto] = useState<PhotoDraft>({ value: null, changed: false });
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState<ShowcaseStatus>('activos');
  // Fotos de las tarjetas (se guardan aparte, bloque 112): id → foto o null.
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
  const { settings } = useSettings();
  const [history, setHistory] = useState<{ productId: string; changes: PriceChange[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Bloque 194: si se llegó desde el aviso «Revisar ahora», la revisión del catálogo se abre y se muestra.
  const [openReview] = useState(() => {
    try {
      const v = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(OPEN_REVIEW_KEY);
      if (v) sessionStorage.removeItem(OPEN_REVIEW_KEY);
      return !!v;
    } catch {
      return false;
    }
  });
  // Bloque 207: el formulario se abre con «Nuevo producto» o al editar; la lista va primero.
  const [formOpen, setFormOpen] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [dictNotes, setDictNotes] = useState<string[]>([]);
  /** El formulario se llenó dictando: el alta queda anotada «por voz» (bloque 193). */
  const [usedVoice, setUsedVoice] = useState(false);
  const [codeHint, setCodeHint] = useState<{ text: string; owner?: Product } | null>(null);
  // Resultado de la última edición rápida, junto a las tarjetas.
  const [cardNotice, setCardNotice] = useState<string | null>(null);
  // Qué partes puede usar (bloque 109): editar, precios, stock, importar e ingresos.
  const access = productsAccess(useSubject());
  // Sin «cambiar precios» el precio de un producto ya creado no se toca aquí.
  const priceLocked = !!form.id && !access.prices;
  const reload = () => repo.listProducts().then(setProducts);
  const loadPhoto = (id: string) => repo.getProductPhoto(id).then((value) => setPhotos((m) => ({ ...m, [id]: value })));
  // Llegó desde «Revisar ahora»: mostrar la revisión cuando ya hay productos.
  useEffect(() => {
    if (openReview && products.length) document.getElementById('catalog-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [openReview, products.length > 0]);
  // Carga las fotos que faltan cuando aparecen productos nuevos.
  useEffect(() => {
    for (const p of products) if (!(p.id in photos)) loadPhoto(p.id);
  }, [products]);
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
    const bulk = form.unit === 'kg' ? buildBulk(form.bulk) : null;
    if (bulk && 'error' in bulk) return setError(bulk.error);
    const prof = parseProfileText(form.profile, { all: true });
    if (prof.errors.length) return setError(`Ficha: ${prof.errors.join('; ')}`);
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
          ...(bulk && 'bulk' in bulk ? { bulk: bulk.bulk } : {}),
          combo: combo.items,
          ...prof.profile,
          active: form.active,
          minStock,
        },
        user,
        { via: usedVoice ? 'voz' : 'formulario' },
      );
      setUsedVoice(false);
      let photoError = '';
      if (photo.changed) {
        try {
          await repo.setProductPhoto(saved.id, photo.value, user);
        } catch (err) {
          photoError = ` (la foto no se guardó: ${(err as Error).message})`;
        }
      }
      if (photo.changed) {
        productPhotos.forget(saved.id); // la Caja vuelve a leerla (bloque 121)
        loadPhoto(saved.id);
      }
      setNotice(`${form.id ? 'Actualizado' : 'Creado'}: ${productLabel(saved)}${photoError}`);
      // Al crear queda abierto para el siguiente; al editar se cierra y vuelve a la lista.
      if (form.id) setFormOpen(false);
      setForm(empty);
      setPhoto({ value: null, changed: false });
      if (history?.productId === saved.id) showHistory(saved.id);
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function toggleActive(p: Product) {
    if (p.active && !confirm(`¿Desactivar "${productLabel(p)}"? Ya no se podrá vender, pero su historial se conserva.`)) return;
    await repo.saveProduct({ ...p, active: !p.active }, user);
    reload();
  }

  async function showHistory(productId: string) {
    setHistory({ productId, changes: await repo.listPriceChanges(productId) });
  }

  /** Edición rápida de la tarjeta (bloque 113): se revisa contra el producto recién leído y se aplica. */
  async function quickSave(p: Product, draft: QuickEditDraft): Promise<string | null> {
    try {
      const fresh = (await repo.listProducts()).find((x) => x.id === p.id) ?? p;
      const plan = planQuickEdit(fresh, draft, access);
      if ('error' in plan) return plan.error;
      setCardNotice(await applyQuickEdit(repo, fresh, plan, user));
      if (history?.productId === p.id) showHistory(p.id);
      reload();
      return null;
    } catch (err) {
      reload();
      return (err as Error).message;
    }
  }

  async function receive(p: Product) {
    const raw = prompt(`Ingreso de mercadería: ¿cuánto${p.unit === 'kg' ? 's kg' : 'as unidades'} de "${productLabel(p)}" llegaron?`);
    if (!raw) return;
    const q = parseQty(raw);
    if (!isValidQty(q, p.unit)) return alert('Cantidad inválida');
    await repo.addStockMovement({ productId: p.id, type: 'purchase', quantity: q, user, note: 'Ingreso de mercadería' });
    reload();
  }

  /** Lo dictado llena solo los campos que se dijeron (bloque 192); el resto queda como la persona lo dejó. */
  function applyDictation(patch: FormDictationPatch, notes: string[]) {
    const { brand, content, note, ...main } = patch;
    setForm((f) => ({
      ...f,
      ...main,
      profile: { ...f.profile, ...(brand != null ? { brand } : {}), ...(content != null ? { content } : {}), ...(note != null ? { note } : {}) },
    }));
    setDictNotes(notes);
    setDictating(false);
    setUsedVoice(true);
    document.getElementById('product-form-name')?.focus();
  }

  function startEdit(p: Product) {
    setForm(toForm(p, products));
    setPhoto({ value: null, changed: false, forId: p.id });
    repo.getProductPhoto(p.id).then((value) => setPhoto((d) => (d.forId === p.id && !d.changed ? { ...d, value } : d)));
    setNotice(null);
    setCodeHint(null);
    setUsedVoice(false);
    setFormOpen(true);
    scrollToForm();
  }

  /** El formulario se dibuja en el siguiente render: se baja hasta él después. */
  function scrollToForm() {
    setTimeout(() => {
      const f = document.getElementById('product-form');
      f?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      f?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    }, 0);
  }

  function openNew() {
    setForm(empty);
    setPhoto({ value: null, changed: false });
    setError(null);
    setCodeHint(null);
    setFormOpen(true);
    scrollToForm();
  }

  function closeForm() {
    setForm(empty);
    setPhoto({ value: null, changed: false });
    setError(null);
    setFormOpen(false);
  }

  /** El lector USB termina con Enter: revisar el código, pitar y pasar al nombre en vez de guardar a medias (bloque 191). */
  function onBarcodeEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const r = barcodeFieldEnter(form.barcode, products, form.id);
    scanFeedback(r.ok);
    if (r.code !== form.barcode) setForm({ ...form, barcode: r.code });
    setCodeHint(r.message ? { text: r.message, owner: r.owner } : null);
    if (r.ok) document.getElementById('product-form-name')?.focus();
  }

  /**
   * Bloque 268: el lector con el foco fuera del campo de código. Con el formulario abierto el código va a su campo (como
   * si se hubiera leído ahí); si no, busca ese producto en la lista.
   */
  useScanTarget((code) => {
    if (showForm) {
      const r = barcodeFieldEnter(code, products, form.id);
      scanFeedback(r.ok);
      setForm((f) => ({ ...f, barcode: r.code }));
      setCodeHint(r.message ? { text: r.message, owner: r.owner } : null);
      if (r.ok) document.getElementById('product-form-name')?.focus();
      return;
    }
    const found = findByCode(products, code);
    scanFeedback(!!found);
    setFilter(code);
    setCategory('');
    setStatus('todos');
    setCardNotice(found ? null : `El código ${code} no es de ningún producto activo.`);
  });

  async function adjust(p: Product) {
    const raw = prompt(`Conteo físico de "${productLabel(p)}" (stock actual en sistema: ${p.stock}):`);
    if (raw == null || raw === '') return;
    const reason = prompt('Motivo del ajuste (conteo, merma, vencido…):') ?? '';
    const r = countAdjustment(p.stock, parseQty(raw), reason, p.unit);
    if ('error' in r) return alert(r.error);
    await repo.addStockMovement({ productId: p.id, type: 'adjustment', quantity: r.diff, user, note: reason.trim() });
    reload();
  }

  /** Sin productos todavía, el formulario ya se ve (no hay lista que mostrar). */
  const showForm = access.edit && (formOpen || !!form.id || products.length === 0);
  const activeCount = products.filter((p) => p.active).length;

  const lowMargin = new Map(lowMarginProducts(products, settings.minMarginPct).map((r) => [r.productId, r]));
  const shown = filterShowcase(products, { query: filter, category, status }, new Set(lowMargin.keys()));

  return (
    <section className="products-screen">
      <PageHeader
        title="Productos"
        description={products.length ? `${products.length === 1 ? '1 producto' : `${products.length} productos`} · ${activeCount} activos` : 'Todavía no hay productos'}
        actions={
          access.edit && (
            <button type="button" className="primary" aria-expanded={showForm} aria-controls="product-form" onClick={() => (showForm && !form.id && products.length ? closeForm() : openNew())}>
              <Ico name="agregar" /> Nuevo producto
            </button>
          )
        }
      />
      {notice && !error && <p className="ok" role="status">{notice}</p>}
      {showForm && <form id="product-form" className="product-form" aria-label={form.id ? 'Editar producto' : 'Nuevo producto'} onSubmit={save}>
        <div className="row between">
          <h2>{form.id ? 'Editar producto' : 'Nuevo producto'}</h2>
          {!dictating && <button type="button" className="reg-mic" onClick={() => { setDictating(true); setDictNotes([]); }}><Ico name="microfono" /> Dictar</button>}
        </div>
        {dictating && (
          <DictationPanel
            categories={categories}
            suppliers={suppliers}
            code={form.barcode}
            onFill={applyDictation}
            onClose={() => setDictating(false)}
          />
        )}
        {dictNotes.length > 0 && (
          <ul className="warn-text" aria-live="polite">
            <li>Se llenó lo que dijiste: revisa los campos antes de guardar.</li>
            {dictNotes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
        <input
          aria-label="Código de barras (escanéalo aquí)"
          data-scan-field
          placeholder="Código de barras (escanéalo aquí)"
          inputMode="numeric"
          autoComplete="off"
          value={form.barcode}
          onChange={(e) => { setForm({ ...form, barcode: e.target.value }); setCodeHint(null); }}
          onKeyDown={onBarcodeEnter}
        />
        {codeHint && (
          <p className="warn-text" role="status" aria-live="polite">
            {codeHint.text}{' '}
            {codeHint.owner && <button type="button" onClick={() => startEdit(codeHint.owner!)}>Editar ese producto</button>}
          </p>
        )}
        <input
          aria-label="Otros códigos del mismo producto (opcional, separados por comas)"
          placeholder="Otros códigos del mismo producto (opcional, separados por comas)"
          value={form.altCodes}
          onChange={(e) => setForm({ ...form, altCodes: e.target.value })}
        />
        <input id="product-form-name" aria-label="Nombre" placeholder="Nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <ProductPhotoField draft={photo} onChange={setPhoto} />
        <ProfileFields value={form.profile} unit={form.unit} onChange={(profile) => setForm({ ...form, profile })} />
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
        {(() => {
          const c = compareWithMarket({ barcode: form.barcode.trim(), altBarcodes: parseAltCodes(form.altCodes), priceCents: 0 }, marketByCode, new Date(), parsePEN(form.price) ?? 0);
          return c ? <MarketLine line={c.line} alert={c.alert} diff={diffText(c)} /> : null;
        })()}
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
        {form.unit === 'kg' && <BulkEditor draft={form.bulk} onChange={(bulk) => setForm({ ...form, bulk })} />}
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
        <div className="row end">
          {(form.id || products.length > 0) && (
            <button type="button" onClick={closeForm}>
              {form.id ? 'Cancelar' : 'Cerrar'}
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
        <select value={status} onChange={(e) => setStatus(e.target.value as ShowcaseStatus)} aria-label="Estado">
          {(Object.keys(SHOWCASE_STATUS_LABEL) as ShowcaseStatus[]).map((k) => (
            <option key={k} value={k}>{SHOWCASE_STATUS_LABEL[k]}</option>
          ))}
        </select>
        {/* Bloque 234: imprimir, exportar e importar van en «Más opciones». */}
        <MoreOptions>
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
            <Ico name="imprimir" /> Lista de precios
          </button>
          <button
            type="button"
            disabled={!products.length}
            title="Baja todos los productos (también los inactivos) en un CSV que abre Excel; las primeras columnas son las de la importación"
            onClick={() => downloadText(catalogFileName(localDayKey(new Date().toISOString())), catalogToCsv(products, suppliers))}
          >
            <Ico name="descargar" /> Exportar catálogo
          </button>
          {onGo && allowed.includes('importar') && (
            <button type="button" onClick={() => onGo('importar')}>
              Importar productos
            </button>
          )}
        </MoreOptions>
      </div>
      {lowMargin.size > 0 && (
        <p className="backup-reminder">
          {lowMargin.size === 1 ? '1 producto tiene' : `${lowMargin.size} productos tienen`} margen bajo
          {settings.minMarginPct != null ? ` (menos de ${settings.minMarginPct}% o a pérdida)` : ' (se venden a pérdida o sin ganancia)'}.
          {status !== 'margen_bajo' && <> <button type="button" className="link" onClick={() => setStatus('margen_bajo')}>Ver solo esos</button></>}
        </p>
      )}
      {/* El total ya va en el título; aquí solo cuando el filtro deja menos. */}
      {shown.length !== products.length && <p className="muted">{shown.length === 1 ? '1 producto' : `${shown.length} productos`} con ese filtro</p>}
      {cardNotice && <p className="ok" role="status">{cardNotice}</p>}
      <div className="product-grid">
        {shown.map((p) => (
          <ProductCard
            access={access}
            key={p.id}
            p={p}
            products={products}
            photo={photos[p.id]}
            lowMargin={lowMargin.get(p.id)}
            minMarginPct={settings.minMarginPct}
            history={history?.productId === p.id ? history.changes : null}
            onQuickSave={quickSave}
            onEdit={() => startEdit(p)}
            onHistory={() => (history?.productId === p.id ? setHistory(null) : showHistory(p.id))}
            onToggle={() => toggleActive(p)}
            onReceive={() => receive(p)}
            onAdjust={() => adjust(p)}
          />
        ))}
      </div>
      {shown.length === 0 && products.length > 0 && <p className="muted">Sin productos con ese filtro.</p>}
      {/* Bloque 207: cómo registrar y las herramientas de precios van después de la lista. */}
      <div className="products-tools">
      {access.edit && (
        <RegisterWays
          allowed={allowed}
          productCount={products.length}
          onGo={onGo}
          onForm={openNew}
        />
      )}
      <div className="card tools-card">
        <h3>Precios y revisión</h3>
        {onGo && allowed.includes('estrategia') && (
          <p className="muted">
            Para costos desde la factura, precio razonable y ofertas:{' '}
            <button type="button" className="link" onClick={() => onGo('estrategia')}>
              abrir Precios y ofertas
            </button>
          </p>
        )}
      {access.prices && <BulkPrices products={products} suppliers={suppliers} categories={categories} user={user} onDone={(msg) => { setNotice(msg); reload(); }} />}
      {access.prices && <SuggestedPrices products={products} suppliers={suppliers} categories={categories} user={user} onDone={(msg) => { setNotice(msg); reload(); }} />}
      {access.prices && <ScheduledPrices products={products} user={user} onDone={(msg) => { setNotice(msg); reload(); }} />}
      <PriceChangesReport products={products} />
      <CatalogReview products={products} open={openReview} onPick={(p) => { setFilter(p.barcode); setCategory(''); setStatus('todos'); }} />
      </div>
      </div>
    </section>
  );
}

