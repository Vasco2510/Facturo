import { useEffect, useMemo, useState } from 'react';
import { lookupCredit, type LookupInfo, type LookupOutcome, type LookupSettings } from '../domain/productLookup';
import type { ScanLookup } from '../domain/catalogLookup';
import type { PantryItem } from '../domain/pantryTemplate';
import { MODE_TEXT, matchText, queryFromInfo, templateMatches, type AssociateMode, type TemplateMatch, type TemplateQuery } from '../domain/registerProposal';
import type { Product } from '../domain/types';

/**
 * Qué proponer al escanear un código que la tienda no tiene (bloques 157 y 188): la ficha del catálogo base propio
 * (siempre; sin internet usa la copia del celular), la plantilla de bodega (por lo que se sepa del producto) y, si la
 * base pública está encendida en Configuración y el catálogo no lo conoce, la ficha de Open Food Facts. Nada se guarda aquí:
 * cada botón le pasa la elección a la pantalla, que muestra la ficha para confirmar o corregir.
 */

/** Lista de candidatos de la plantilla con sus botones. */
export function TemplateMatchList({
  matches,
  onProduct,
  onItem,
}: {
  matches: TemplateMatch[];
  onProduct: (p: Product, mode: AssociateMode) => void;
  onItem: (item: PantryItem) => void;
}) {
  const [modes, setModes] = useState<Record<string, AssociateMode>>({});
  if (!matches.length) return null;
  return (
    <div className="card inset scan-template">
      <strong>¿Es de tu plantilla de bodega?</strong>
      <ul>
        {matches.map((m) => {
          if (m.kind === 'item') {
            return (
              <li key={`i-${m.item.group}-${m.item.name}-${m.item.brand}-${m.item.content}`}>
                {matchText(m)}{' '}
                <button type="button" onClick={() => onItem(m.item)}>Crearlo con este código</button>
              </li>
            );
          }
          const mode = modes[m.product.id] ?? m.mode;
          return (
            <li key={`p-${m.product.id}`}>
              {matchText(m)}
              {m.modes.length > 1 && (
                <div role="radiogroup" aria-label="Cómo asociar el código">
                  {m.modes.map((x) => (
                    <label key={x} className="row">
                      <input type="radio" name={`mode-${m.product.id}`} checked={mode === x} onChange={() => setModes((c) => ({ ...c, [m.product.id]: x }))} />
                      <span>{MODE_TEXT[x].title}</span>
                    </label>
                  ))}
                </div>
              )}
              <small className="muted">{MODE_TEXT[mode].help}</small>
              <div>
                <button type="button" onClick={() => onProduct(m.product, mode)}>Es este: asociar el código</button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface ScanProposalProps {
  code: string;
  products: readonly Product[];
  /** Configuración de la base pública (apagada por defecto). */
  settings: LookupSettings;
  /** Catálogo base y, si está encendida, la base pública (`scanLookup` de src/lookup). */
  lookup: ScanLookup;
  /** Lo que ya se sabe del producto escrito a mano (para buscar en la plantilla cuando no hay consulta afuera). */
  typed?: TemplateQuery;
  onProduct: (p: Product, mode: AssociateMode) => void;
  onItem: (item: PantryItem) => void;
  /** «Usar esta ficha»: con `withPhoto` la persona pidió traer también la foto. */
  onUseInfo: (info: LookupInfo, withPhoto: boolean) => void;
}

export function ScanProposal({ code, products, settings, lookup, typed, onProduct, onItem, onUseInfo }: ScanProposalProps) {
  const [outcome, setOutcome] = useState<LookupOutcome | 'buscando'>('buscando');
  const [withPhoto, setWithPhoto] = useState(false);
  const label = lookup.label(settings.enabled);

  useEffect(() => {
    let alive = true;
    setOutcome('buscando');
    setWithPhoto(false);
    lookup.lookup(code, { online: settings.enabled }).then(
      (o) => alive && setOutcome(o),
      () => alive && setOutcome({ status: 'unavailable', reason: 'No se pudo consultar la base: completa la ficha a mano' }),
    );
    return () => {
      alive = false;
    };
  }, [code, settings.enabled, lookup]);

  const info = outcome !== 'buscando' && outcome.status === 'found' ? outcome.info : null;
  const matches = useMemo(() => {
    const q = info ? queryFromInfo(info) : typed ?? null;
    return q ? templateMatches(q, products) : [];
  }, [info, typed, products]);

  return (
    <div className="scan-proposal">
      <TemplateMatchList matches={matches} onProduct={onProduct} onItem={onItem} />
      {outcome === 'buscando' && <p className="muted" role="status">Buscando el código en {label}…</p>}
      {info && (
        <div className="card inset scan-online">
          <strong>{info.source} propone:</strong>
          <p>
            {[info.name, info.brand, info.content].filter(Boolean).join(' · ')}
            {info.category ? <small className="muted"> · categoría: {info.category}</small> : null}
          </p>
          <small className="muted">
            {lookupCredit(info)}.{' '}
            {info.sourceUrl && <a href={info.sourceUrl} target="_blank" rel="noreferrer noopener">Ver en la fuente</a>}
          </small>
          {info.imageUrl && settings.usePhoto && (
            <label className="row">
              <input type="checkbox" checked={withPhoto} onChange={(e) => setWithPhoto(e.target.checked)} />
              <span>Traer también su foto de {info.source} (se descarga solo si marcas esto; licencia CC BY-SA)</span>
            </label>
          )}
          <div>
            <button type="button" className="primary" onClick={() => onUseInfo(info, withPhoto)}>Usar esta ficha (la confirmas o corriges)</button>
          </div>
        </div>
      )}
      {outcome !== 'buscando' && outcome.status === 'not_found' && <p className="muted">Este código no está en el catálogo base{settings.enabled ? ' ni en la base pública' : ''}: completa la ficha a mano.</p>}
      {outcome !== 'buscando' && (outcome.status === 'unavailable' || outcome.status === 'skipped') && <p className="muted">{outcome.reason}</p>}
    </div>
  );
}
