import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { askTidy, createAdviceProvider } from '../../data/aiClient';
import { applyTidy, TIDY_FIELD_LABEL, tidyPlan, type TidyProposal } from '../../domain/catalogTidy';
import { localDayKey } from '../../domain/closing';
import { KNOWN_CATEGORIES } from '../../domain/productDictation';
import { productLabel } from '../../domain/productProfile';
import type { Product } from '../../domain/types';
import { PageHeader } from '../facturo';

const SHOW = 60;

/**
 * Vitrina › Ordenar catálogo (bloque 170): nombres importados como «GASEOSA INCAKOLA 500ML» pasan a nombre, marca,
 * contenido y categoría. Las reglas proponen al instante y sin internet; con un asistente elegido, «Mejorar con la IA»
 * revisa el lote. Todo es una propuesta: se marca lo que se aplica y se guarda con `repo.saveProduct`.
 */
export function CatalogTidyView({ user }: { user: string }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<TidyProposal[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hasAi = useMemo(() => createAdviceProvider(undefined, 'catalogo') != null, []);

  const categories = useMemo(() => {
    const own = (products ?? []).map((p) => p.category).filter((c): c is string => !!c);
    return [...new Set([...own, ...KNOWN_CATEGORIES])];
  }, [products]);
  const active = useMemo(() => (products ?? []).filter((p) => p.active), [products]);

  const reload = () =>
    repo.listProducts().then((list) => {
      setProducts(list);
      setProposals(null);
    }, (e: Error) => setError(e.message));
  useEffect(() => void reload(), []);

  const shown = useMemo(() => proposals ?? (products ? tidyPlan(products, { categories }) : []), [proposals, products, categories]);

  async function improve() {
    setBusy(true);
    try {
      const r = await askTidy(shown, { categories, active }, localDayKey(new Date().toISOString()).slice(0, 7));
      setProposals(r.proposals);
      setNotice(r.notice ?? null);
    } finally {
      setBusy(false);
    }
  }

  async function apply(chosen: TidyProposal[]) {
    if (!products) return;
    setBusy(true);
    setError(null);
    const byId = new Map(products.map((p) => [p.id, p]));
    let done = 0;
    try {
      for (const x of chosen) {
        const p = byId.get(x.productId);
        if (!p) continue;
        await repo.saveProduct(applyTidy(p, x), user);
        done++;
      }
      setNotice(`${done} producto${done === 1 ? '' : 's'} ordenado${done === 1 ? '' : 's'}.`);
    } catch (e) {
      setError(`${done ? `Se ordenaron ${done}; ` : ''}no se pudo guardar el resto: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      await reload();
    }
  }

  if (!products)
    return (
      <section className="catalog-tidy">
        <PageHeader title="Ordenar catálogo" />
        <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error ?? 'Cargando…'}</p>
      </section>
    );

  return (
    <section className="catalog-tidy">
      <PageHeader
        title="Ordenar catálogo"
        description="Nombres importados en mayúsculas pasan a nombre, marca, contenido y categoría. Revisa y marca lo que quieres aplicar: nada cambia solo."
      />
      {hasAi && shown.length > 0 && (
        <div className="row">
          <button type="button" onClick={() => void improve()} disabled={busy}>{busy ? 'Pidiendo a la IA…' : 'Mejorar con la IA'}</button>
        </div>
      )}
      {notice && <p className="muted" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <CatalogTidyList proposals={shown} products={products} busy={busy} onApply={(c) => void apply(c)} />
    </section>
  );
}

/** La lista con sus casillas (separada para la prueba de humo). */
export function CatalogTidyList({ proposals, products, busy = false, onApply }: { proposals: TidyProposal[]; products: readonly Product[]; busy?: boolean; onApply: (chosen: TidyProposal[]) => void }) {
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set());
  if (!proposals.length) return <p className="muted">El catálogo ya está ordenado: no hay nada que proponer.</p>;
  const names = new Map(products.map((p) => [p.id, productLabel(p)]));
  const list = proposals.slice(0, SHOW);
  const chosen = list.filter((x) => !off.has(x.productId));
  const toggle = (id: string) => setOff((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  return (
    <>
      <p>
        {proposals.length} propuesta{proposals.length === 1 ? '' : 's'}
        {proposals.length > SHOW ? ` (se muestran las primeras ${SHOW})` : ''}.
      </p>
      <ul className="tidy-list">
        {list.map((x) => (
          <li key={x.productId} className="card">
            <label className="row wrap">
              <input type="checkbox" checked={!off.has(x.productId)} onChange={() => toggle(x.productId)} />
              <span><s className="muted">{names.get(x.productId) ?? x.before.name}</s> → <strong>{productLabel(x.after)}</strong>{x.source === 'ia' && <small className="muted"> (IA)</small>}</span>
            </label>
            <dl className="tidy-fields">
              {x.changed.map((f) => (
                <div key={f}>
                  <dt>{TIDY_FIELD_LABEL[f]}</dt>
                  <dd>{x.after[f]}</dd>
                </div>
              ))}
            </dl>
            {x.duplicates.length > 0 && (
              <p className="warn-text">Posible duplicado de: {x.duplicates.map((id) => names.get(id) ?? id).join(', ')}</p>
            )}
          </li>
        ))}
      </ul>
      <div className="row">
        <button type="button" className="primary" disabled={busy || !chosen.length} onClick={() => onApply(chosen)}>
          {busy ? 'Guardando…' : `Aplicar ${chosen.length} marcada${chosen.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </>
  );
}
