import { IGV_KINDS, IGV_LABEL, PROFILE_LIMITS, SUNAT_UNITS, type ProfileText } from '../../domain/productProfile';
import type { Unit } from '../../domain/types';

/**
 * Ficha completa del producto (bloque 154): marca, contenido, unidades por caja, IGV, perecible, ubicación, stock
 * máximo, alias, unidad SUNAT y nota. Todo opcional y plegado: el alta rápida no cambia. Los valores viven como texto
 * (`ProfileText`); `parseProfileText` los lee al guardar.
 */
export function ProfileFields({ value, unit, onChange }: { value: ProfileText; unit: Unit; onChange: (v: ProfileText) => void }) {
  const set = (k: keyof ProfileText, v: string) => onChange({ ...value, [k]: v });
  const filled = Object.values(value).some((v) => v.trim() !== '');
  return (
    <details className="profile-fields" open={filled}>
      <summary>Ficha completa (marca, contenido, IGV, caja, ubicación…)</summary>
      <div className="row wrap">
        <input aria-label="Marca" placeholder="Marca" maxLength={PROFILE_LIMITS.brand} value={value.brand} onChange={(e) => set('brand', e.target.value)} />
        <input aria-label="Contenido" placeholder="Contenido (500 ml, 1 kg…)" maxLength={PROFILE_LIMITS.content} value={value.content} onChange={(e) => set('content', e.target.value)} />
        <input aria-label="Unidades por caja del proveedor" placeholder="Unidades por caja (caja x 12)" inputMode="numeric" value={value.caseUnits} onChange={(e) => set('caseUnits', e.target.value)} />
      </div>
      <div className="row wrap">
        <select aria-label="Afectación del IGV" value={value.igv} onChange={(e) => set('igv', e.target.value)}>
          <option value="">IGV: gravado (lo normal)</option>
          {IGV_KINDS.filter((k) => k !== 'gravado').map((k) => (
            <option key={k} value={k}>{IGV_LABEL[k]}</option>
          ))}
        </select>
        <select aria-label="Unidad SUNAT" value={value.sunatUnit} onChange={(e) => set('sunatUnit', e.target.value)}>
          <option value="">Unidad SUNAT: {unit === 'kg' ? 'KGM (kilogramo)' : 'NIU (unidad)'}</option>
          {SUNAT_UNITS.map((u) => (
            <option key={u.code} value={u.code}>{u.code} · {u.label}</option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={value.perishable === 'si'} onChange={(e) => set('perishable', e.target.checked ? 'si' : '')} /> Perecible
        </label>
        <input aria-label="Vida útil en días" placeholder="Vida útil típica (días)" inputMode="numeric" value={value.shelfLifeDays} onChange={(e) => set('shelfLifeDays', e.target.value)} />
      </div>
      <div className="row wrap">
        <input aria-label="Ubicación" placeholder="Ubicación (pasillo 2, estante B)" maxLength={PROFILE_LIMITS.location} value={value.location} onChange={(e) => set('location', e.target.value)} />
        <input aria-label="Stock máximo" placeholder="Stock máximo (opcional)" inputMode="decimal" value={value.maxStock} onChange={(e) => set('maxStock', e.target.value)} />
      </div>
      <input aria-label="Alias de búsqueda" placeholder="Alias de búsqueda, separados por | (cola | gaseosa negra)" value={value.aliases} onChange={(e) => set('aliases', e.target.value)} />
      <input aria-label="Nota del producto" placeholder="Nota (opcional)" maxLength={PROFILE_LIMITS.note} value={value.note} onChange={(e) => set('note', e.target.value)} />
    </details>
  );
}
