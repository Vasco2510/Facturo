import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { PANTRY_TEMPLATE, pantryGroups, pantryKey, pantryLabel, pantryProductInputs, type PantryItem } from '../../domain/pantryTemplate';
import { foldText } from '../../domain/search';
import type { Product } from '../../domain/types';
import { EmptyState, PageHeader } from '../facturo';
import { Ico } from '../Ico';

/**
 * Vitrina › Plantilla (bloque 155): «Elegir de la plantilla». Se marcan grupos o productos de la bodega peruana y se
 * crean inactivos (sin precio ni código real) por `repo.importProducts`, igual en los dos backends. Los que ya están
 * en el catálogo salen marcados y no se vuelven a crear.
 */
export function PantryTemplateView({ user }: { user: string }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () => repo.listProducts().then(setProducts);
  useEffect(() => {
    void reload();
  }, []);

  const groups = useMemo(() => pantryGroups(), []);
  const have = useMemo(() => new Set((products ?? []).map((p) => pantryKey(p))), [products]);
  const q = foldText(query);
  const visible = (it: PantryItem) => !q || pantryKey(it).includes(q) || foldText(it.category).includes(q);
  const chosen = PANTRY_TEMPLATE.filter((it) => picked.has(pantryKey(it)) && !have.has(pantryKey(it)));

  const toggle = (keys: string[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });

  const create = async () => {
    if (!products || !chosen.length) return;
    setBusy(true);
    setError(null);
    try {
      const plan = pantryProductInputs(chosen, products);
      if (plan.inputs.length) await repo.importProducts(plan.inputs, user, { via: 'plantilla' });
      const n = plan.inputs.length;
      setNotice(
        `${n} producto${n === 1 ? '' : 's'} creado${n === 1 ? '' : 's'} inactivo${n === 1 ? '' : 's'}` +
          (plan.skipped.length ? ` · ${plan.skipped.length} ya estaban` : '') +
          '. Ponles precio y escanea su código real en Vitrina › Productos para activarlos.',
      );
      setPicked(new Set());
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!products) return <p className="muted" role="status">Cargando…</p>;
  const shown = groups.map((g) => ({ g, items: g.items.filter(visible) })).filter((x) => x.items.length);
  const createLabel = `Crear ${chosen.length} inactivo${chosen.length === 1 ? '' : 's'}`;
  return (
    <section className="pantry-template">
      <PageHeader
        title="Plantilla de productos"
        description={<>Productos comunes de una bodega peruana, <strong>sin código ni precio</strong>: se crean inactivos hasta que les pongas precio y escanees el real.</>}
        actions={
          <button type="button" className="primary" onClick={() => void create()} disabled={busy || !chosen.length}>
            <Ico name="agregar" /> {createLabel}
          </button>
        }
      />
      <div className="pantry-search">
        <label className="field">
          Buscar en la plantilla
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Inca Kola, arroz, limpieza…" />
        </label>
        {picked.size > 0 && <button type="button" onClick={() => setPicked(new Set())}>Quitar marcas ({picked.size})</button>}
      </div>
      {notice && <p className="ok" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {shown.length === 0 && (
        <EmptyState title="Nada con esa búsqueda" text="Prueba con una marca, un tipo de producto o una categoría." action={<button type="button" onClick={() => setQuery('')}>Borrar la búsqueda</button>} />
      )}
      {shown.map(({ g, items }) => {
        const free = items.filter((it) => !have.has(pantryKey(it)));
        const all = free.length > 0 && free.every((it) => picked.has(pantryKey(it)));
        const some = free.some((it) => picked.has(pantryKey(it)));
        return (
          <div key={g.id} className="card pantry-group">
            {/* La casilla va al lado del «summary», no dentro (bloque 208, hallazgo T12: control dentro de otro control). */}
            <div className="pantry-group-head">
              <label className="pantry-check">
                <input
                  type="checkbox"
                  checked={all}
                  ref={(el) => { if (el) el.indeterminate = some && !all; }}
                  disabled={!free.length}
                  onChange={(e) => toggle(free.map(pantryKey), e.target.checked)}
                />
                <strong>{g.label}</strong>
              </label>
              <span className="muted">{items.length} productos{items.length > free.length ? ` · ${items.length - free.length} ya están` : ''}</span>
            </div>
            <details open={!!q}>
              <summary>Ver los {items.length} productos</summary>
              <ul className="plain pantry-items">
                {items.map((it) => {
                  const key = pantryKey(it);
                  const there = have.has(key);
                  return (
                    <li key={key}>
                      <label className="pantry-check">
                        <input type="checkbox" checked={there || picked.has(key)} disabled={there} onChange={(e) => toggle([key], e.target.checked)} />
                        <span>{pantryLabel(it)}</span>
                      </label>
                      <span className="muted">
                        {it.category}
                        {it.unit === 'kg' ? ' · a granel' : ''}
                        {it.igv === 'exonerado' ? ' · exonerado' : ''}
                        {it.perishable ? ' · perecible' : ''}
                        {there ? ' · ya está' : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </details>
          </div>
        );
      })}
      {chosen.length > 0 && (
        <div className="pantry-bar" role="region" aria-label="Productos marcados">
          <span>{chosen.length} marcado{chosen.length === 1 ? '' : 's'}</span>
          <button type="button" className="primary" onClick={() => void create()} disabled={busy}>{createLabel}</button>
        </div>
      )}
    </section>
  );
}
