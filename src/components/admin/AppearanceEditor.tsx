import { useState, type CSSProperties } from 'react';
import { resizeLogo } from '../../settings/resizeLogo';
import { DEFAULT_TYPOGRAPHY, FONT_OPTIONS, SIZE_OPTIONS, typographyToCssVars, type Typography } from '../../domain/typography';
import { DEFAULT_THEME, THEME_LABELS, normalizeHex, themeToCssVars, themeWarnings, type Theme } from '../../domain/theme';

/** Editor de colores con vista previa en vivo (solo en la vista previa hasta que se guarda). */
interface Props {
  theme: Theme;
  onChange: (t: Theme) => void;
  businessName: string;
  logo: string | null;
  onLogoChange: (logo: string | null) => void;
  typography: Typography;
  onTypographyChange: (t: Typography) => void;
}

export function AppearanceEditor({ theme, onChange, businessName, logo, onLogoChange, typography, onTypographyChange }: Props) {
  const [logoError, setLogoError] = useState<string | null>(null);
  const warnings = themeWarnings(theme);
  const typoVars = typographyToCssVars(typography);
  const previewVars = { ...themeToCssVars(theme), ...typoVars, fontFamily: 'var(--font)', fontSize: 'var(--font-size)' } as CSSProperties;
  return (
    <>
      <h3>Logo</h3>
      <div className="row logo-row">
        {logo ? <img src={logo} alt="Logo actual" className="logo big" /> : <span className="muted">Sin logo</span>}
        <label className="button-like">
          {logo ? 'Cambiar logo' : 'Subir logo'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                onLogoChange(await resizeLogo(file));
                setLogoError(null);
              } catch (err) {
                setLogoError((err as Error).message);
              }
            }}
          />
        </label>
        {logo && (
          <button type="button" onClick={() => onLogoChange(null)}>
            Quitar
          </button>
        )}
      </div>
      <small className="muted">PNG, JPG, WebP o SVG de hasta 1 MB. Se reduce a 256 px y también se usa como ícono de la pestaña.</small>
      {logoError && <p className="error">{logoError}</p>}

      <h3>Colores</h3>
      <div className="colors">
        {(Object.keys(THEME_LABELS) as (keyof Theme)[]).map((k) => (
          <ColorField key={k} label={THEME_LABELS[k]} value={theme[k]} onChange={(v) => onChange({ ...theme, [k]: v })} />
        ))}
      </div>
      <h3>Tipografía</h3>
      <div className="font-options">
        {FONT_OPTIONS.map((f) => (
          <button key={f.id} type="button" className={typography.font === f.id ? 'selected' : ''} style={{ fontFamily: f.stack }} onClick={() => onTypographyChange({ ...typography, font: f.id })}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="methods" role="group" aria-label="Tamaño de letra">
        {SIZE_OPTIONS.map((s) => (
          <button key={s.id} type="button" className={typography.size === s.id ? 'selected' : ''} style={{ fontSize: s.px }} onClick={() => onTypographyChange({ ...typography, size: s.id })}>
            {s.label}
          </button>
        ))}
      </div>

      <h3>Vista previa</h3>
      <div className="preview" style={previewVars} aria-label="Vista previa">
        <div className="brand">
          {logo && <img src={logo} alt="" className="logo" />}
          <strong>{businessName}</strong>
        </div>
        <div className="card">
          <span>Arroz extra 1 kg · S/ 4.80</span>
          <small className="muted">Texto secundario</small>
          <p className="ok" style={{ margin: 0 }}>Venta #12 registrada</p>
          <div className="row end">
            <button type="button">Cancelar</button>
            <button type="button" className="primary">Cobrar S/ 9.60</button>
          </div>
        </div>
      </div>
      {warnings.length > 0 && (
        <ul className="warn-text">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="row end">
        <button type="button" onClick={() => onTypographyChange({ ...DEFAULT_TYPOGRAPHY })}>Restaurar tipografía</button>
        <button type="button" onClick={() => onChange({ ...DEFAULT_THEME })}>Restaurar colores</button>
      </div>
    </>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="color-field">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
        <input
          type="text"
          defaultValue={value}
          key={value}
          maxLength={7}
          onBlur={(e) => {
            const v = normalizeHex(e.target.value);
            if (v) onChange(v);
            else e.target.value = value;
          }}
          aria-label={`${label} (hex)`}
        />
      </div>
    </label>
  );
}
