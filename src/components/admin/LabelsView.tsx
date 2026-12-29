import { productLabel } from '../../domain/productProfile';
import { useEffect, useMemo, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { changedSince, LABELS_PER_PAGE, shelfLabel } from '../../domain/labels';
import type { PriceChange, Product } from '../../domain/types';
import { repo } from '../../data';
import { LabelsSheet } from '../../print/LabelsSheet';
import { printElement } from '../../print/printElement';
import { Ico } from '../Ico';

const today = () => localDayKey(new Date().toISOString());

/** Admin › Etiquetas: imprimir etiquetas de góndola, todas, elegidas o las de precio cambiado. */
export function LabelsView() {
  const [products, setProducts] = useState<Product[]>([]);
  const [changes, setChanges] = useState<PriceChange[]>([]);
  const [mode, setMode] = useState<'elegir' | 'cambios'>('cambios');
  const [since, setSince] = useState(today);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [copies, setCopies] = useState(1);
  const [businessName, setBusinessName] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      const [ps, settings] = await Promise.all([repo.listProducts(), repo.getSettings()]);
      const all = (await Promise.all(ps.map((p) => repo.listPriceChanges(p.id)))).flat();
      if (!alive) return;
      setProducts(ps.filter((p) => p.active));
      setChanges(all);
      setBusinessName(settings.businessName);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const chosen = useMemo(
    () => (mode === 'cambios' ? changedSince(products, changes, since, localDayKey) : products.filter((p) => picked.has(p.id))),
    [mode, products, changes, since, picked],
  );
  const labels = chosen.flatMap((p) => Array.from({ length: copies }, () => shelfLabel(p)));
  const noBars = chosen.filter((p) => !shelfLabel(p).ean13).length;
  const q = filter.trim().toLowerCase();
  const visible = q ? products.filter((p) => productLabel(p).toLowerCase().includes(q) || p.barcode.includes(q)) : products;

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section className="labels">
      <div className="row wrap">
        <label><input type="radio" checked={mode === 'cambios'} onChange={() => setMode('cambios')} /> Precio cambiado desde</label>
        <input type="date" aria-label="Desde" value={since} disabled={mode !== 'cambios'} onChange={(e) => setSince(e.target.value)} />
        <label><input type="radio" checked={mode === 'elegir'} onChange={() => setMode('elegir')} /> Elegir productos</label>
      </div>

      {mode === 'elegir' && (
        <>
          <div className="row wrap">
            <input placeholder="Buscar" aria-label="Buscar producto" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <button type="button" onClick={() => setPicked(new Set(visible.map((p) => p.id)))}>Marcar los visibles</button>
            <button type="button" onClick={() => setPicked(new Set())}>Quitar todos</button>
          </div>
          <ul className="scroll pick-list">
            {visible.map((p) => (
              <li key={p.id}>
                <label><input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} /> {productLabel(p)} <small className="muted">{p.barcode}</small></label>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="row wrap">
        <label className="field">Copias de cada una <input type="number" min={1} max={20} value={copies} onChange={(e) => setCopies(Math.min(20, Math.max(1, Math.floor(Number(e.target.value) || 1))))} /></label>
      </div>
      <p>
        {chosen.length === 0
          ? mode === 'cambios' ? 'Ningún producto cambió de precio desde esa fecha.' : 'Marca los productos que quieres imprimir.'
          : `${labels.length} etiqueta${labels.length === 1 ? '' : 's'}, ${Math.ceil(labels.length / LABELS_PER_PAGE)} hoja${labels.length > LABELS_PER_PAGE ? 's' : ''} A4.`}
        {noBars > 0 && ` ${noBars} sin código EAN-13: se imprime solo el número.`}
      </p>
      <button type="button" className="primary" disabled={labels.length === 0} onClick={() => printElement(<LabelsSheet labels={labels} businessName={businessName} />, { pageCss: 'size: A4; margin: 8mm;' })}>
        <Ico name="imprimir" /> Imprimir etiquetas
      </button>
      {labels.length > 0 && (
        <div className="labels-preview" aria-label="Vista previa">
          <LabelsSheet labels={labels.slice(0, 6)} businessName={businessName} />
        </div>
      )}
    </section>
  );
}
