import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { PANTRY_TEMPLATE, pantryGroups, pantryKey, pantryLabel, pantryProductInputs, type PantryItem } from '../../domain/pantryTemplate';
import { foldText } from '../../domain/search';
import type { Product } from '../../domain/types';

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

  if (!products) return <p className="muted">Cargando…</p>;
  return (
    <section className="pantry-template">
      <h2>Elegir de la plantilla</h2>
      <p className="muted">
        Productos comunes de una bodega peruana: nombre, marca, contenido, categoría e IGV. No traen código de barras ni precio:
        se crean <strong>inactivos</strong> con un código interno hasta que les pongas precio (a partir del costo o de la factura) y
        escanees el producto real.
      </p>
      <div className="row wrap">
        <label className="field">
          Buscar
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Inca Kola, arroz, limpieza…" />
        </label>
        <button type="button" onClick={() => void create()} disabled={busy || !chosen.length}>
          Crear {chosen.length} inactivo{chosen.length === 1 ? '' : 's'}
        </button>
        {picked.size > 0 && <button type="button" className="link" onClick={() => setPicked(new Set())}>Quitar marcas</button>}
      </div>
      {notice && <p className="ok" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {groups.map((g) => {
        const items = g.items.filter(visible);
        if (!items.length) return null;
        const free = items.filter((it) => !have.has(pantryKey(it)));
        const all = free.length > 0 && free.every((it) => picked.has(pantryKey(it)));
        return (
          <details key={g.id} open={!!q}>
            <summary>
              <label onClick={(e) => e.stopPropagation()}>
                <input type="checkbox" checked={all} disabled={!free.length} onChange={(e) => toggle(free.map(pantryKey), e.target.checked)} />{' '}
                <strong>{g.label}</strong>
              </label>{' '}
              <span className="muted">{items.length} productos{items.length > free.length ? ` · ${items.length - free.length} ya están` : ''}</span>
            </summary>
            <ul className="plain">
              {items.map((it) => {
                const key = pantryKey(it);
                const there = have.has(key);
                return (
                  <li key={key}>
                    <label>
                      <input type="checkbox" checked={there || picked.has(key)} disabled={there} onChange={(e) => toggle([key], e.target.checked)} /> {pantryLabel(it)}
                    </label>{' '}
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
        );
      })}
    </section>
  );
}
