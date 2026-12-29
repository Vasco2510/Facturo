/**
 * Vistas dentro de una pantalla (bloque 212): en pantallas anchas, botones con `aria-pressed`; en el celular, si son
 * más de `listFrom`, una lista «Ver» (antes 9 u 11 botones en varias filas: ley de Hick, hallazgo T5 de la auditoría).
 * Los dos se dibujan y el CSS muestra uno solo (`display: none` también los saca del lector de pantalla).
 */
export function SubViews<T extends string>({
  label,
  options,
  value,
  onChange,
  listFrom = 5,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  listFrom?: number;
}) {
  const asList = options.length >= listFrom;
  return (
    <div className={`subviews${asList ? ' as-list' : ''}`}>
      <div className="tabs small subviews-tabs" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.id} type="button" className={value === o.id ? 'selected' : ''} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
      {asList && (
        <label className="field subviews-select">
          {label}
          <select value={value} onChange={(e) => onChange(e.target.value as T)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
