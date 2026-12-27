import { useEffect, useMemo, useState } from 'react';
import { backend, repo } from '../../data';
import { syncCatalogBase } from '../../lookup';
import { EmptyState, PageHeader } from '../facturo';
import { Ico } from '../Ico';
import { CATALOG_SOURCES, catalogCredit, type CatalogBaseItem, type CatalogSource } from '../../domain/catalogBase';
import {
  EMPTY_CATALOG_FORM,
  canEditCatalog,
  catalogDuplicates,
  catalogLabel,
  formFromItem,
  inputFromForm,
  inputFromItem,
  mergeCatalogItems,
  searchCatalog,
  sourceText,
  type CatalogForm,
  type CatalogQuery,
} from '../../domain/catalogEdit';
import { KNOWN_CATEGORIES } from '../../domain/productDictation';
import { useSubject } from '../../session/SessionContext';

const SOURCES: (CatalogSource | 'todas')[] = ['todas', 'off', 'opf', 'obf', 'plantilla', 'mercado', 'manual'];

/** Junta los cambios con la lista (reemplaza por id), sin sacar los ocultos: aquí se ven todos. */
function withChanges(list: CatalogBaseItem[], changes: CatalogBaseItem[]): CatalogBaseItem[] {
  const byId = new Map(list.map((i) => [i.id, i]));
  for (const c of changes) byId.set(c.id, c);
  return [...byId.values()];
}

/**
 * Vitrina › Catálogo base (bloque 189): los productos de referencia que propone el escaneo. El dueño busca, corrige
 * (queda «corregido»: una importación nueva no lo pisa), oculta y une duplicados; el resto del personal solo mira.
 * La lógica está en `domain/catalogEdit.ts`; se guarda con `repo.saveCatalogBaseItem` (`save_catalog_base_item`).
 */
export function CatalogBaseView({ user }: { user: string }) {
  const subject = useSubject();
  const canEdit = canEditCatalog(subject);
  const [items, setItems] = useState<CatalogBaseItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'buscar' | 'duplicados'>('buscar');
  const [query, setQuery] = useState<CatalogQuery>({ text: '', showHidden: false, source: 'todas', onlyEdited: false });
  const [editing, setEditing] = useState<{ id?: string; form: CatalogForm } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (backend.kind !== 'supabase') return;
    repo.listCatalogBase().then(setItems, (e: Error) => setError(e.message));
  }, []);

  const found = useMemo(() => (items ? searchCatalog(items, query) : { items: [], total: 0 }), [items, query]);
  const dups = useMemo(() => (items && tab === 'duplicados' ? catalogDuplicates(items) : []), [items, tab]);

  /** Trae solo lo que cambió y pone al día la copia del celular. */
  const refresh = async () => {
    const since = items?.reduce((m, i) => (i.updatedAt > m ? i.updatedAt : m), '') || undefined;
    const changes = await repo.listCatalogBase(since);
    setItems((list) => withChanges(list ?? [], changes));
    void syncCatalogBase(true);
  };

  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await what();
      await refresh();
      setNotice(done);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!editing) return;
    const prev = editing.id ? items?.find((i) => i.id === editing.id) : undefined;
    const r = inputFromForm(editing.form, editing.id, prev?.hidden);
    if ('error' in r) return setFormError(r.error);
    setFormError(null);
    const ok = await run(() => repo.saveCatalogBaseItem(r.item, user), editing.id ? `Corregido «${r.item.name}».` : `Agregado «${r.item.name}».`);
    if (ok) setEditing(null);
  };

  const toggleHidden = (i: CatalogBaseItem) =>
    run(() => repo.saveCatalogBaseItem(inputFromItem(i, { hidden: !i.hidden }), user), i.hidden ? `«${i.name}» vuelve a proponerse al escanear.` : `«${i.name}» ya no se propone al escanear.`);

  const merge = (keep: CatalogBaseItem, drop: CatalogBaseItem) => {
    const plan = mergeCatalogItems(keep, drop);
    if ('error' in plan) return setError(plan.error);
    void run(async () => {
      await repo.saveCatalogBaseItem(plan.drop, user);
      await repo.saveCatalogBaseItem(plan.keep, user);
    }, `Unidos: queda «${catalogLabel(keep)}» (${sourceText(keep)}).`);
  };

  if (backend.kind !== 'supabase') {
    return (
      <section className="catalog-base">
        <PageHeader title="Catálogo base" />
        <EmptyState
          icon={<Ico name="nube" />}
          title="El catálogo base vive en la nube"
          text="Son miles de productos de referencia de Perú que se proponen al escanear un código que no tienes. Se usa y se corrige con la nube encendida. Mientras tanto, la Plantilla de Vitrina trae los productos comunes de una bodega."
        />
      </section>
    );
  }

  const set = <K extends keyof CatalogForm>(k: K, v: CatalogForm[K]) => setEditing((e) => (e ? { ...e, form: { ...e.form, [k]: v } } : e));

  return (
    <section className="catalog-base">
      <PageHeader
        title="Catálogo base"
        description={<>Productos de referencia que se proponen al escanear un código que no tienes ({items ? `${items.filter((i) => !i.hidden).length} visibles` : 'cargando…'}).</>}
        actions={
          canEdit && (
            <button type="button" onClick={() => { setEditing({ form: { ...EMPTY_CATALOG_FORM } }); setFormError(null); }}>
              <Ico name="agregar" /> Agregar uno a mano
            </button>
          )
        }
      />
      {!canEdit && <p className="muted">Solo el dueño corrige el catálogo base; tú puedes buscar y mirar.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="ok-text" role="status">{notice}</p>}

      <div className="row wrap" role="tablist" aria-label="Catálogo base">
        <button type="button" role="tab" aria-selected={tab === 'buscar'} className={tab === 'buscar' ? 'primary' : ''} onClick={() => setTab('buscar')}>Buscar y corregir</button>
        <button type="button" role="tab" aria-selected={tab === 'duplicados'} className={tab === 'duplicados' ? 'primary' : ''} onClick={() => setTab('duplicados')}>Duplicados</button>
      </div>

      {editing && (
        <div className="card inset catalog-edit">
          <strong>{editing.id ? 'Corregir ficha' : 'Agregar a mano'}</strong>
          <label className="field">Nombre <input value={editing.form.name} maxLength={120} onChange={(e) => set('name', e.target.value)} /></label>
          <div className="row wrap">
            <label className="field">Marca <input value={editing.form.brand} maxLength={60} onChange={(e) => set('brand', e.target.value)} /></label>
            <label className="field">Contenido <input value={editing.form.content} maxLength={30} placeholder="500 ml" onChange={(e) => set('content', e.target.value)} /></label>
          </div>
          <div className="row wrap">
            <label className="field">
              Categoría
              <input list="catalog-categories" value={editing.form.category} maxLength={60} onChange={(e) => set('category', e.target.value)} />
              <datalist id="catalog-categories">{KNOWN_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label className="field">Código de barras <input inputMode="numeric" value={editing.form.barcode} maxLength={14} onChange={(e) => set('barcode', e.target.value.replace(/\D/g, ''))} /></label>
          </div>
          <div className="row wrap">
            <label className="field">
              Unidad
              <select value={editing.form.unit} onChange={(e) => set('unit', e.target.value as CatalogForm['unit'])}>
                <option value="und">Unidad</option>
                <option value="kg">Kilo (granel)</option>
              </select>
            </label>
            <label className="field">
              IGV
              <select value={editing.form.igv} onChange={(e) => set('igv', e.target.value as CatalogForm['igv'])}>
                <option value="gravado">Gravado (18 %)</option>
                <option value="exonerado">Exonerado</option>
                <option value="inafecto">Inafecto</option>
              </select>
            </label>
            <label className="row">
              <input type="checkbox" checked={editing.form.perishable} onChange={(e) => set('perishable', e.target.checked)} />
              <span>Perecible</span>
            </label>
            <label className="field">Vida útil (días) <input inputMode="numeric" value={editing.form.shelfLifeDays} maxLength={4} onChange={(e) => set('shelfLifeDays', e.target.value)} /></label>
          </div>
          {formError && <p className="error" role="alert">{formError}</p>}
          <div className="row">
            <button type="button" className="primary" disabled={busy} onClick={() => void save()}>Guardar</button>
            <button type="button" onClick={() => setEditing(null)}>Cancelar</button>
          </div>
        </div>
      )}

      {tab === 'buscar' && (
        <>
          <div className="row wrap">
            <label className="field">
              Buscar
              <input type="search" value={query.text} placeholder="nombre, marca o código" onChange={(e) => setQuery((q) => ({ ...q, text: e.target.value }))} />
            </label>
            <label className="field">
              Fuente
              <select value={query.source} onChange={(e) => setQuery((q) => ({ ...q, source: e.target.value as CatalogQuery['source'] }))}>
                {SOURCES.map((s) => <option key={s} value={s}>{s === 'todas' ? 'Todas' : CATALOG_SOURCES[s].label}</option>)}
              </select>
            </label>
            <label className="row">
              <input type="checkbox" checked={!!query.showHidden} onChange={(e) => setQuery((q) => ({ ...q, showHidden: e.target.checked }))} />
              <span>Ver ocultos</span>
            </label>
            <label className="row">
              <input type="checkbox" checked={!!query.onlyEdited} onChange={(e) => setQuery((q) => ({ ...q, onlyEdited: e.target.checked }))} />
              <span>Solo corregidos</span>
            </label>
          </div>
          {items && <p className="muted">{found.total > found.items.length ? `Primeros ${found.items.length} de ${found.total}: afina la búsqueda.` : `${found.total} encontrados.`}</p>}
          <ul className="catalog-list">
            {found.items.map((i) => (
              <li key={i.id} className={i.hidden ? 'muted' : ''}>
                <strong>{catalogLabel(i)}</strong>
                <small className="muted">
                  {' '}· {i.barcode ?? 'sin código'}{i.category ? ` · ${i.category}` : ''} · {sourceText(i)}
                  {catalogCredit(i) ? ` · ${catalogCredit(i)}` : ''}
                </small>
                {canEdit && (
                  <span className="row">
                    <button type="button" disabled={busy} onClick={() => { setEditing({ id: i.id, form: formFromItem(i) }); setFormError(null); }}>Corregir</button>
                    <button type="button" disabled={busy} onClick={() => void toggleHidden(i)}>{i.hidden ? 'Mostrar' : 'Ocultar'}</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {tab === 'duplicados' && (
        <>
          <p className="muted">Fichas visibles con el mismo nombre, marca y contenido. Elige con cuál quedarte: se completa con lo que le falte de la otra y la otra se oculta.</p>
          {items && !dups.length && <p>No hay duplicados.</p>}
          {dups.map((g) => (
            <div key={g.map((i) => i.id).join('-')} className="card inset">
              <strong>{catalogLabel(g[0])}</strong>
              <ul>
                {g.map((i) => (
                  <li key={i.id}>
                    {i.barcode ?? 'sin código'} · {i.category ?? 'sin categoría'} · {sourceText(i)}{' '}
                    {canEdit && g.length === 2 && (
                      <button type="button" disabled={busy} onClick={() => merge(i, g.find((x) => x.id !== i.id)!)}>Quedarme con esta</button>
                    )}
                  </li>
                ))}
              </ul>
              {canEdit && g.length > 2 && <small className="muted">Son {g.length}: oculta las que sobren desde «Buscar y corregir».</small>}
            </div>
          ))}
        </>
      )}
      <p className="muted catalog-credit">
        <small>Datos de Open Food Facts, Open Products Facts y Open Beauty Facts (licencia ODbL) y de la plantilla de bodega.</small>
      </p>
    </section>
  );
}
