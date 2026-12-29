import { useState } from 'react';
import { formatPrefixList, parsePrefixList, type ScaleConfig } from '../../domain/scale';

/** Formato de las etiquetas de la balanza: se copia del manual de la balanza o de una etiqueta impresa. */
export function ScaleEditor({ value, onChange }: { value: ScaleConfig; onChange: (v: ScaleConfig) => void }) {
  const [prefixText, setPrefixText] = useState(formatPrefixList(value.prefixes));
  const prefixesOk = parsePrefixList(prefixText) != null;
  return (
    <div className="card inset">
      <label className="check">
        <input type="checkbox" checked={value.enabled} onChange={(e) => onChange({ ...value, enabled: e.target.checked })} /> Leer etiquetas de balanza (productos a granel)
      </label>
      {value.enabled && (
        <>
          <label className="field">
            Prefijos de la etiqueta (2 dígitos, 20 a 29; rangos con guion)
            <input
              value={prefixText}
              onChange={(e) => {
                setPrefixText(e.target.value);
                const list = parsePrefixList(e.target.value);
                if (list) onChange({ ...value, prefixes: list });
              }}
            />
          </label>
          {!prefixesOk && <p className="error">Usa prefijos del 20 al 29, por ejemplo: 21-23, 26</p>}
          <div className="row wrap">
            <label className="field">
              Dígitos del código de producto (PLU)
              <select value={value.pluDigits} onChange={(e) => onChange({ ...value, pluDigits: Number(e.target.value) })}>
                <option value={4}>4</option>
                <option value={5}>5</option>
                <option value={6}>6</option>
              </select>
            </label>
            <label className="field">
              La etiqueta trae
              <select value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as ScaleConfig['mode'] })}>
                <option value="weight">el peso en gramos</option>
                <option value="price">el precio en céntimos</option>
              </select>
            </label>
          </div>
          <p className="muted">
            Formato: {value.prefixes[0] ?? '2x'} + {'P'.repeat(value.pluDigits)} (PLU) + {'V'.repeat(10 - value.pluDigits)} ({value.mode === 'weight' ? 'gramos' : 'céntimos'}) + dígito verificador.
            Asigna el PLU a cada producto a granel en Vitrina › Productos. Si el 20 se usa para códigos internos, no lo pongas aquí.
          </p>
        </>
      )}
    </div>
  );
}
