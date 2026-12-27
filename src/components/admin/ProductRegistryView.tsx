import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import type { ActivityEntry } from '../../domain/activity';
import { localDayKey } from '../../domain/closing';
import {
  auditLines,
  PRODUCT_VIAS,
  productHistory,
  productRegistry,
  registryByUser,
  registryToCsv,
  registryUsers,
  timeOfIso,
  VIA_LABEL,
  type RegistryFilter,
} from '../../domain/productAudit';
import { productLabel } from '../../domain/productProfile';
import type { PriceChange, Product } from '../../domain/types';
import { downloadText } from '../../export/download';
import { EmptyState, PageHeader } from '../facturo';
import { Ico } from '../Ico';

const SHOW = 100;
const dmy = (iso: string) => localDayKey(iso).split('-').reverse().join('/');

/**
 * Vitrina › Registros (bloque 193): quién registró cada producto, cuándo y por dónde (voz, formulario, plantilla,
 * importación, caja), y quién lo cambió por última vez. Filtros por persona, fechas y vía; CSV; historial de cada uno.
 */
export function ProductRegistryView() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [changes, setChanges] = useState<PriceChange[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState<RegistryFilter>({});
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([repo.listProducts(), repo.listActivity(), repo.listAllPriceChanges()])
      .then(([p, a, c]) => { setProducts(p); setActivity(a); setChanges(c); })
      .catch((e) => setError((e as Error).message));
  }, []);

  const rows = useMemo(() => (products ? productRegistry(products, f) : []), [products, f]);
  const byUser = useMemo(() => (products ? registryByUser(products) : []), [products]);
  const users = useMemo(() => (products ? registryUsers(products) : []), [products]);
  const named = byUser.filter((u) => u.user !== 'sin dato');
  const unknown = byUser.find((u) => u.user === 'sin dato')?.count ?? 0;

  if (error) return <p className="error" role="alert">No se pudo cargar: {error}</p>;
  if (!products) return <p className="muted" role="status">Cargando…</p>;

  const set = (patch: Partial<RegistryFilter>) => setF((x) => ({ ...x, ...patch }));
  const csv = () => downloadText(`registros-productos-${localDayKey(new Date().toISOString())}.csv`, registryToCsv(rows));

  return (
    <section className="registry">
      <PageHeader
        title="Registros de productos"
        description="Quién registró cada producto, cuándo y por dónde. Toca un producto para ver su historial."
        actions={
          <button type="button" onClick={csv} disabled={!rows.length}>
            <Ico name="descargar" /> Descargar CSV
          </button>
        }
      />

      {named.length > 0 && (
        <div className="registry-summary" role="group" aria-label="Productos registrados por persona">
          <span className="registry-summary-label">Por persona</span>
          {named.map((u) => (
            <button key={u.user} type="button" className={f.user === u.user ? 'chip selected' : 'chip'} aria-pressed={f.user === u.user}
              onClick={() => set({ user: f.user === u.user ? undefined : u.user })}>
              {u.user} · {u.count}
            </button>
          ))}
          {unknown > 0 && <span className="registry-summary-label">sin dato · {unknown}</span>}
        </div>
      )}

      <div className="card registry-filters" role="search" aria-label="Filtrar registros">
        <label className="field">Persona
          <select value={f.user ?? ''} onChange={(e) => set({ user: e.target.value || undefined })}>
            <option value="">Todas</option>
            {users.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </label>
        <label className="field">Por dónde
          <select value={f.via ?? ''} onChange={(e) => set({ via: (e.target.value || undefined) as RegistryFilter['via'] })}>
            <option value="">Todas</option>
            {PRODUCT_VIAS.map((v) => <option key={v} value={v}>{VIA_LABEL[v]}</option>)}
            <option value="sin-dato">sin dato</option>
          </select>
        </label>
        <label className="field">Desde<input type="date" value={f.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} /></label>
        <label className="field">Hasta<input type="date" value={f.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} /></label>
        <label className="registry-check"><input type="checkbox" checked={!!f.includeEdits} onChange={(e) => set({ includeEdits: e.target.checked })} /> Incluir cambios de ficha</label>
      </div>

      {rows.length === 0 ? (
        products.length ? (
          <EmptyState title="Ningún registro con esos filtros" text="Cambia la persona, las fechas o «Por dónde»." action={<button type="button" onClick={() => setF({})}>Quitar filtros</button>} />
        ) : (
          <EmptyState title="Todavía no hay productos" text="Regístralos en Vitrina › Registrar o en Productos; aquí verás quién y cuándo." />
        )
      ) : (
        <>
          <p className="muted" role="status">{rows.length} {rows.length === 1 ? 'registro' : 'registros'}{rows.length > SHOW ? ` (se muestran ${SHOW}; el CSV trae todos)` : ''}</p>
          <div className="registry-scroll">
          <table className="registry-table">
            <caption className="sr-only">Registros de productos</caption>
            <thead><tr><th>Cuándo</th><th>Quién</th><th>Qué</th><th>Producto</th></tr></thead>
            <tbody>
              {rows.slice(0, SHOW).map((r) => {
                const key = `${r.product.id}-${r.action}`;
                return [
                  <tr key={key}>
                    <td>{r.at ? `${dmy(r.at)} ${timeOfIso(r.at)}` : <span className="muted">sin dato</span>}</td>
                    <td>{r.user ?? <span className="muted">sin dato</span>}</td>
                    <td>{r.action === 'registro' ? `Registró${r.via ? ` (${VIA_LABEL[r.via]})` : ''}` : 'Cambió la ficha'}</td>
                    <td>
                      <button type="button" className="link" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                        {productLabel(r.product)}
                      </button>{' '}
                      <small className="registry-code">{r.product.barcode}{r.product.active ? '' : ' · inactivo'}</small>
                    </td>
                  </tr>,
                  open === key && (
                    <tr key={`${key}-h`} className="registry-history">
                      <td colSpan={4}>
                        <ul className="plain">
                          {auditLines(r.product.audit).map((l) => <li key={l}><small>{l}</small></li>)}
                          {productHistory(r.product, changes, activity).map((h, i) => (
                            <li key={i}><small>{dmy(h.at)} {timeOfIso(h.at)} · {h.user} · {h.text}</small></li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
          </div>
        </>
      )}
    </section>
  );
}
