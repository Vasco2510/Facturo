import { MAX_PORTIONS, STOCK_CONTROL_LABEL, type StockControl } from '../../domain/bulk';
import { addPortionDraft, type BulkDraft, type PortionDraft } from '../../domain/bulkDraft';

/**
 * Formas de vender un producto a granel (bloque 151): por peso, por monto y porciones fijas con nombre, precio y peso
 * aproximado, monto mínimo y control de stock. Se muestra solo si el producto es «A granel (kg)».
 */
export function BulkEditor({ draft, onChange }: { draft: BulkDraft; onChange: (d: BulkDraft) => void }) {
  const setPortion = (i: number, patch: Partial<PortionDraft>) => onChange({ ...draft, portions: draft.portions.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <fieldset className="bulk-editor">
      <legend>Formas de venta a granel</legend>
      <label className="check">
        <input type="checkbox" checked={draft.byWeight} onChange={(e) => onChange({ ...draft, byWeight: e.target.checked })} /> Por peso (kg o gramos, escrito o de la balanza)
      </label>
      <label className="check">
        <input type="checkbox" checked={draft.byAmount} onChange={(e) => onChange({ ...draft, byAmount: e.target.checked })} /> Por monto («S/ 0.50 de apio»: la cantidad sale del precio por kg)
      </label>
      <div className="bulk-portions">
        <strong>Porciones fijas ({draft.portions.length}/{MAX_PORTIONS})</strong>
        {draft.portions.map((x, i) => (
          <div className="row" key={x.id}>
            <input aria-label={`Nombre de la porción ${i + 1}`} placeholder="Nombre (atado chico)" value={x.name} onChange={(e) => setPortion(i, { name: e.target.value })} />
            <input inputMode="decimal" aria-label={`Precio de la porción ${i + 1}`} placeholder="Precio S/" value={x.price} onChange={(e) => setPortion(i, { price: e.target.value })} />
            <input inputMode="numeric" aria-label={`Gramos de la porción ${i + 1}`} placeholder="Gramos aprox." value={x.grams} onChange={(e) => setPortion(i, { grams: e.target.value })} />
            <input inputMode="numeric" aria-label={`Unidades de la porción ${i + 1}`} placeholder="Unidades aprox. (opcional)" value={x.pieces} onChange={(e) => setPortion(i, { pieces: e.target.value })} />
            <button type="button" className="link" aria-label={`Quitar la porción ${i + 1}`} onClick={() => onChange({ ...draft, portions: draft.portions.filter((_, j) => j !== i) })}>✕</button>
          </div>
        ))}
        <button type="button" disabled={draft.portions.length >= MAX_PORTIONS} onClick={() => onChange(addPortionDraft(draft))}>+ Agregar porción</button>
      </div>
      <div className="row">
        <input inputMode="decimal" aria-label="Monto mínimo por venta (opcional)" placeholder="Monto mínimo por venta S/ (opcional)" value={draft.minAmount} onChange={(e) => onChange({ ...draft, minAmount: e.target.value })} />
        <select aria-label="Control de stock del granel" value={draft.stockControl} onChange={(e) => onChange({ ...draft, stockControl: e.target.value as StockControl })}>
          {(Object.keys(STOCK_CONTROL_LABEL) as StockControl[]).map((k) => (
            <option key={k} value={k}>{STOCK_CONTROL_LABEL[k]}</option>
          ))}
        </select>
      </div>
    </fieldset>
  );
}
