import { useEffect, useRef, useState } from 'react';
import { isValidGS1 } from '../domain/barcode';
import { parsePEN } from '../domain/money';
import { useAuthorizer } from './Authorizer';
import type { Product } from '../domain/types';
import { repo } from '../data';
import { ScanProposal } from './ScanProposal';
import { useSettings } from '../settings/SettingsContext';
import { scanLookup } from '../lookup';
import { applyCodeChange } from '../domain/productRegister';
import { MODE_TEXT, type AssociateMode } from '../domain/registerProposal';
import { noteWithSource, type LookupInfo } from '../domain/productLookup';
import { pantryLabel, type PantryItem } from '../domain/pantryTemplate';
import { productLabel } from '../domain/productProfile';
import type { ProductSaveInput } from '../domain/productSave';
import { fichaMissing, missingText, type FichaPrefill } from '../domain/fichaFill';
import { formatPEN } from '../domain/money';
import { deviceStorage, draftForCode, quickDraft, quickFieldsOf, quickWorthKeeping, readDrafts, recoveredText, removeDraft, upsertDraft, writeDrafts, type RegisterDraft } from '../domain/registerDrafts';
import { useSession } from '../session/SessionContext';
import { Ico } from './Ico';

/**
 * Registrar en la misma caja un código que no existe. Lo autoriza un usuario con «Ver y editar productos»
 * (él mismo si lo tiene, o otro con su PIN) porque fija un precio; la bitácora guarda quién autorizó.
 * Al guardar, el producto entra al carrito. `prefill` (bloque 236, «Completar ficha» del cuadro de precios de mercado)
 * llega con nombre, presentación y el precio promedio. La ficha no se guarda sin nombre, precio y presentación.
 */
export function QuickRegister({ barcode, prefill, onSaved, onCancel, storage = deviceStorage() }: { barcode: string; prefill?: FichaPrefill; onSaved: (p: Product) => void; onCancel: () => void; storage?: Storage | null }) {
  // Bloque 272: si este código quedó a medio registrar (hoy o hace una semana, aquí o en Vitrina › Registrar), se sigue
  // desde donde quedó. Lo que llega de «Completar ficha» (precios de mercado) gana sobre el borrador.
  const [recovered] = useState<RegisterDraft | undefined>(() => (prefill ? undefined : draftForCode(readDrafts(storage), barcode)));
  const from = recovered ? quickFieldsOf(recovered) : undefined;
  const [name, setName] = useState(prefill?.name ?? from?.name ?? '');
  const [price, setPrice] = useState(prefill?.priceCents ? (prefill.priceCents / 100).toFixed(2) : (from?.price ?? ''));
  const [content, setContent] = useState(prefill?.content ?? from?.content ?? '');
  const [stock, setStock] = useState(from?.stock ?? '');
  const [category, setCategory] = useState(from?.category ?? '');
  const session = useSession();
  const userName = session.user?.name ?? 'Caja';
  const [error, setError] = useState<string | null>(null);
  const { settings } = useSettings();
  const [products, setProducts] = useState<Product[]>([]);
  // Bloque 157: ficha propuesta (plantilla o base pública) y producto de la plantilla al que se asocia el código.
  const [extra, setExtra] = useState<{ brand?: string; note?: string }>(prefill?.brand ? { brand: prefill.brand } : from ? { ...(from.brand ? { brand: from.brand } : {}), ...(from.note ? { note: from.note } : {}) } : {});
  const [assoc, setAssoc] = useState<{ product: Product; mode: AssociateMode } | null>(null);
  const [busy, setBusy] = useState(false);
  const authorizer = useAuthorizer('registrar_producto');
  useEffect(() => {
    let alive = true;
    repo.listProducts().then((l) => alive && setProducts(l), () => {});
    return () => {
      alive = false;
    };
  }, []);
  // Lo escrito se guarda como borrador de este código mientras se escribe (cancelar o salir no lo pierde).
  const saved = useRef(false);
  useEffect(() => {
    const fields = { name, content, price, stock, category, ...extra };
    if (saved.current || !quickWorthKeeping(fields)) return;
    const t = setTimeout(() => {
      if (saved.current) return;
      const list = readDrafts(storage);
      writeDrafts(storage, upsertDraft(list, quickDraft(barcode, fields, { at: new Date().toISOString(), user: userName }, draftForCode(list, barcode))));
    }, 400);
    return () => clearTimeout(t);
  }, [name, content, price, stock, category, extra, barcode]);
  function forgetDraft() {
    writeDrafts(storage, removeDraft(readDrafts(storage), barcode));
  }

  const looksNumeric = /^\d{8}$|^\d{12,14}$/.test(barcode);
  const missingNow = fichaMissing({ name, priceCents: parsePEN(price), content });

  async function save() {
    setError(null);
    const priceCents = parsePEN(price);
    const missing = fichaMissing({ name, priceCents, content });
    if (missing.length) return setError(`${missingText(missing)} La ficha necesita nombre, precio de venta y presentación.`);
    const initial = stock ? Number(stock) : 0;
    if (!Number.isInteger(initial) || initial < 0) return setError('Stock inicial inválido');
    setBusy(true);
    try {
      const auth = await authorizer.check();
      let input: ProductSaveInput;
      if (assoc) {
        // El código real se asocia al producto de la plantilla: se completa su precio y queda activo (el stock entra por movimientos).
        input = { ...assoc.product, priceCents: priceCents!, note: undefined, ...(assoc.product.content ? {} : { content: content.trim() }) };
        applyCodeChange(assoc.product, input, barcode, assoc.mode);
      } else {
        input = { barcode, name, priceCents: priceCents!, stock: initial, unit: 'und', active: true, content: content.trim(), ...(category.trim() ? { category } : {}), ...extra };
      }
      const p = await repo.saveProduct(input, auth.by, { authorized: true });
      saved.current = true;
      forgetDraft();
      onSaved(p);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  function pickProduct(p: Product, mode: AssociateMode) {
    setAssoc({ product: p, mode });
    setName(productLabel(p));
    if (p.content) setContent(p.content);
    setCategory(p.category ?? '');
    if (p.priceCents > 0) setPrice((p.priceCents / 100).toFixed(2));
  }
  function pickItem(item: PantryItem) {
    setAssoc(null);
    setName(item.name);
    setCategory(item.category);
    setExtra(item.brand ? { brand: item.brand } : {});
    if (item.content) setContent(item.content);
  }
  function pickInfo(info: LookupInfo) {
    setAssoc(null);
    setName(info.name);
    if (info.category) setCategory(info.category);
    setExtra({ ...(info.brand ? { brand: info.brand } : {}), ...(noteWithSource('', false, info) ? { note: noteWithSource('', false, info) } : {}) });
    if (info.content) setContent(info.content);
  }

  return (
    <div id="quick-register" className="card inset quick-register">
      <strong>Registrar el código {barcode}</strong>
      {looksNumeric && !isValidGS1(barcode) && (
        <p className="warn-text">Este código no pasa el dígito verificador. Revisa que se haya leído bien antes de registrarlo.</p>
      )}
      {looksNumeric && (
        <ScanProposal
          code={barcode}
          products={products}
          settings={settings.lookup}
          lookup={scanLookup}
          typed={name.trim().length >= 3 ? { name } : undefined}
          onProduct={pickProduct}
          onItem={pickItem}
          onUseInfo={(info) => pickInfo(info)}
        />
      )}
      {assoc && (
        <p className="warn-text">
          Se asociará a «{pantryLabel(assoc.product)}»: {MODE_TEXT[assoc.mode].title.toLowerCase()}.{' '}
          <button type="button" className="link" onClick={() => setAssoc(null)}>No, crear uno nuevo</button>
        </p>
      )}
      {recovered && <p className="ok-text" role="status">{recoveredText(recovered, new Date())}</p>}
      {prefill && (
        <p className="ok-text">
          Ficha completada con lo encontrado{prefill.priceCents ? `: precio ${formatPEN(prefill.priceCents)}${prefill.pricesUsed > 1 ? ` (promedio de ${prefill.pricesUsed} precios)` : ''}` : ''}. Revisa y guarda.
        </p>
      )}
      <label className="field">Nombre <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field">Presentación <input value={content} maxLength={40} onChange={(e) => setContent(e.target.value)} placeholder="botella 500 ml, sachet 50 ml, bolsa 1 kg" /></label>
      <div className="quick-price-row">
        <label className="field">Precio (S/) <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></label>
        <button
          type="button"
          className="primary quick-save"
          onClick={save}
          disabled={busy || !authorizer.available}
          aria-label={busy ? 'Guardando…' : 'Guardar y agregar'}
          title="Guardar y agregar al carrito"
        >
          <Ico name="check" size={28} />
        </button>
      </div>
      {!assoc && <label className="field">Stock inicial <input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} placeholder="0" /></label>}
      <label className="field">Categoría (opcional) <input value={category} onChange={(e) => setCategory(e.target.value)} /></label>
      {authorizer.fields}
      {!error && missingNow.length > 0 && <p className="muted">{missingText(missingNow)}</p>}
      {error && <p className="error">{error}</p>}
      <div className="row end">
        {recovered && (
          <button type="button" className="link" onClick={() => { saved.current = true; forgetDraft(); onCancel(); }} disabled={busy}>Borrar borrador</button>
        )}
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </div>
  );
}
