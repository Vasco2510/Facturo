import { productLabel } from '../../domain/productProfile';
import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { buildGuides, GUIDE_AMOUNTS, guideProducts, parseGuideAmounts } from '../../domain/portionGuide';
import { formatPEN } from '../../domain/money';
import type { Product } from '../../domain/types';
import { PortionGuideSheet } from '../../print/PortionGuideSheet';
import { printElement } from '../../print/printElement';
import { Ico } from '../Ico';

const amountsText = (cents: number[]) => cents.map((c) => (c / 100).toFixed(2).replace(/\.00$/, '')).join(', ');

/** Vitrina › Porciones (bloque 152): equivalencias por producto a granel y hoja imprimible para el mostrador. */
export function PortionGuideView() {
  const [products, setProducts] = useState<Product[]>([]);
  const [businessName, setBusinessName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [amountsInput, setAmountsInput] = useState(amountsText(GUIDE_AMOUNTS));
  const [withPhotos, setWithPhotos] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([repo.listProducts(), repo.getSettings()]).then(([ps, s]) => {
      if (!alive) return;
      setProducts(ps);
      setBusinessName(s.businessName);
    });
    return () => {
      alive = false;
    };
  }, []);

  const amounts = parseGuideAmounts(amountsInput);
  const available = useMemo(() => guideProducts(products), [products]);
  const guides = useMemo(() => buildGuides(products, picked.size ? picked : null, amounts ?? GUIDE_AMOUNTS), [products, picked, amounts]);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section className="portion-guide">
      <h2>Guía de porciones</h2>
      <p className="muted">Cuánto entregar por cada monto, para pegar en el mostrador. Se calcula con el precio por kg de cada producto a granel.</p>
      {available.length === 0 ? (
        <p className="muted">Aún no hay productos a granel con precio. Créalos en Vitrina › Productos con la unidad «A granel (kg)».</p>
      ) : (
        <>
          <div className="row wrap">
            <label className="field">
              Montos de la tabla (S/)
              <input value={amountsInput} onChange={(e) => setAmountsInput(e.target.value)} aria-invalid={!amounts} />
            </label>
            <label><input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} /> Con foto del producto</label>
          </div>
          {!amounts && <p className="error">Escribe montos como 0.50, 1, 2 (separados por coma).</p>}
          <details>
            <summary>Elegir productos ({picked.size ? `${picked.size} marcados` : 'todos'})</summary>
            <div className="row wrap">
              <button type="button" onClick={() => setPicked(new Set(available.map((p) => p.id)))}>Marcar todos</button>
              <button type="button" onClick={() => setPicked(new Set())}>Quitar marcas (imprime todos)</button>
            </div>
            <ul className="scroll pick-list">
              {available.map((p) => (
                <li key={p.id}>
                  <label><input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} /> {productLabel(p)} <small className="muted">{formatPEN(p.priceCents)} el kg</small></label>
                </li>
              ))}
            </ul>
          </details>
          <button
            type="button"
            className="primary"
            disabled={guides.length === 0 || !amounts}
            onClick={() => printElement(<PortionGuideSheet guides={guides} businessName={businessName} withPhotos={withPhotos} />, { pageCss: 'size: A4; margin: 10mm;' })}
          >
            <Ico name="imprimir" /> Imprimir guía
          </button>
          <div className="portion-preview" aria-label="Vista previa">
            <PortionGuideSheet guides={guides} withPhotos={withPhotos} />
          </div>
        </>
      )}
    </section>
  );
}
