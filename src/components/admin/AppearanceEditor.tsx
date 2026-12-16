import { useEffect, useState, type CSSProperties } from 'react';
import {
  APPEARANCE_SECTIONS,
  appearanceChanges,
  appearanceOf,
  discardAppearance,
  restoredAppearance,
  sampleSale,
  withAppearance,
  type Appearance,
  type AppearanceSectionId,
} from '../../domain/appearance';
import { formatPEN } from '../../domain/money';
import { settingsProblem } from '../../domain/settings';
import { DEFAULT_THEME, THEME_LABELS, normalizeHex, themeToCssVars, themeWarnings, type Theme } from '../../domain/theme';
import { ticketModel } from '../../domain/ticket';
import { DEFAULT_TYPOGRAPHY, FONT_OPTIONS, SIZE_OPTIONS, typographyToCssVars } from '../../domain/typography';
import { Ticket } from '../../print/Ticket';
import { resizeLogo } from '../../settings/resizeLogo';
import { useSettings } from '../../settings/SettingsContext';

/**
 * Vitrina › Apariencia (bloque 140): la cara del sistema por secciones (Marca, Colores, Letras, Estilo, Textos, Ícono)
 * como borrador, con vista previa en vivo de la Caja, un ticket y una tarjeta de producto. Nada cambia en la app hasta
 * «Guardar»; «Descartar cambios» vuelve a lo guardado y «Restaurar todo» pone la apariencia de fábrica (en borrador).
 */
export function AppearanceView({ initialSection = 'marca' }: { initialSection?: AppearanceSectionId }) {
  const { settings, save } = useSettings();
  const [draft, setDraft] = useState<Appearance>(() => appearanceOf(settings));
  const [section, setSection] = useState<AppearanceSectionId>(initialSection);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Si la configuración se carga o cambia desde otra pantalla, el borrador parte de ella.
  useEffect(() => setDraft(appearanceOf(settings)), [settings]);

  const saved = appearanceOf(settings);
  const changes = appearanceChanges(saved, draft);
  const edit = (patch: Partial<Appearance>) => {
    setDraft({ ...draft, ...patch });
    setNotice(null);
  };
  const current = APPEARANCE_SECTIONS.find((s) => s.id === section) ?? APPEARANCE_SECTIONS[0];

  async function onSave() {
    const next = withAppearance(settings, draft);
    const problem = settingsProblem(next);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await save(next);
      setError(null);
      setNotice('Apariencia guardada: ya se ve en toda la app');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="appearance">
      <h2>Apariencia</h2>
      <p className="muted">Cambia la cara de Facturo sin programar. Mira la vista previa y, cuando te guste, toca «Guardar».</p>
      <nav className="tabs small" aria-label="Secciones de Apariencia">
        {APPEARANCE_SECTIONS.map((s) => (
          <button key={s.id} type="button" className={section === s.id ? 'selected' : ''} onClick={() => setSection(s.id)}>
            {s.label}
          </button>
        ))}
      </nav>
      <div className="appearance-layout">
        <div className="card appearance-editor">
          <h3>{current.label}</h3>
          <small className="muted">{current.help}</small>
          {section === 'marca' && <BrandSection draft={draft} onChange={edit} />}
          {section === 'colores' && <ColorsSection theme={draft.theme} onChange={(theme) => edit({ theme })} />}
          {section === 'letras' && <LettersSection draft={draft} onChange={edit} />}
          {section === 'estilo' && <Soon text="Esquinas (rectas, suaves, redondas), densidad y tamaño de los botones de la Caja." />}
          {section === 'textos' && (
            <>
              <label className="field">
                <span>Mensaje al pie del ticket</span>
                <input value={draft.ticketFooter} maxLength={200} onChange={(e) => edit({ ticketFooter: e.target.value })} />
              </label>
              <Soon text="Saludo de la Caja, encabezado del ticket, redes o WhatsApp y los nombres de los módulos." />
            </>
          )}
          {section === 'icono' && (
            <>
              <p>Hoy el logo de la Marca también es el ícono de la pestaña del navegador.</p>
              {draft.logo ? <img src={draft.logo} alt="Ícono actual" className="logo big" /> : <span className="muted">Sin logo: se usa el ícono de Facturo.</span>}
              <Soon text="Íconos de 192 y 512 px para instalar la app en el celular con la marca del negocio." />
            </>
          )}
        </div>
        <AppearancePreview draft={draft} />
      </div>
      {error && <p className="error">{error}</p>}
      {notice && !error && <p className="ok">{notice}</p>}
      {changes.length > 0 && <p className="warn-text">Sin guardar: {changes.join(', ')}.</p>}
      <div className="row end">
        <button
          type="button"
          onClick={() => {
            if (!window.confirm('¿Restaurar la apariencia de fábrica? Se quitan el logo, los colores y las letras elegidos (el nombre del negocio queda). No se guarda hasta que toques «Guardar».')) return;
            edit(restoredAppearance(draft));
          }}
        >
          Restaurar todo
        </button>
        <button type="button" disabled={changes.length === 0} onClick={() => { setDraft(discardAppearance(settings)); setError(null); }}>
          Descartar cambios
        </button>
        <button type="button" className="primary" disabled={busy || changes.length === 0} onClick={onSave}>
          Guardar
        </button>
      </div>
    </section>
  );
}

function Soon({ text }: { text: string }) {
  return (
    <p className="muted">
      <strong>Pronto.</strong> {text}
    </p>
  );
}

function BrandSection({ draft, onChange }: { draft: Appearance; onChange: (p: Partial<Appearance>) => void }) {
  const [logoError, setLogoError] = useState<string | null>(null);
  const logo = draft.logo;
  return (
    <>
      <label className="field">
        <span>Nombre visible (cabecera y ticket)</span>
        <input value={draft.businessName} maxLength={60} onChange={(e) => onChange({ businessName: e.target.value })} />
      </label>
      <span className="muted">Logo</span>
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
                onChange({ logo: await resizeLogo(file) });
                setLogoError(null);
              } catch (err) {
                setLogoError((err as Error).message);
              }
            }}
          />
        </label>
        {logo && (
          <button type="button" onClick={() => onChange({ logo: null })}>
            Quitar
          </button>
        )}
      </div>
      <small className="muted">PNG, JPG, WebP o SVG de hasta 1 MB. Se reduce a 256 px y también se usa como ícono de la pestaña.</small>
      {logoError && <p className="error">{logoError}</p>}
    </>
  );
}

function ColorsSection({ theme, onChange }: { theme: Theme; onChange: (t: Theme) => void }) {
  const warnings = themeWarnings(theme);
  return (
    <>
      <div className="colors">
        {(Object.keys(THEME_LABELS) as (keyof Theme)[]).map((k) => (
          <ColorField key={k} label={THEME_LABELS[k]} value={theme[k]} onChange={(v) => onChange({ ...theme, [k]: v })} />
        ))}
      </div>
      {warnings.length > 0 && (
        <ul className="warn-text">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="row end">
        <button type="button" onClick={() => onChange({ ...DEFAULT_THEME })}>Colores de fábrica</button>
      </div>
      <Soon text="Temas listos con un toque y modo oscuro." />
    </>
  );
}

function LettersSection({ draft, onChange }: { draft: Appearance; onChange: (p: Partial<Appearance>) => void }) {
  const typography = draft.typography;
  return (
    <>
      <div className="font-options">
        {FONT_OPTIONS.map((f) => (
          <button key={f.id} type="button" className={typography.font === f.id ? 'selected' : ''} style={{ fontFamily: f.stack }} onClick={() => onChange({ typography: { ...typography, font: f.id } })}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="methods" role="group" aria-label="Tamaño de letra">
        {SIZE_OPTIONS.map((s) => (
          <button key={s.id} type="button" className={typography.size === s.id ? 'selected' : ''} style={{ fontSize: s.px }} onClick={() => onChange({ typography: { ...typography, size: s.id } })}>
            {s.label}
          </button>
        ))}
      </div>
      <div className="row end">
        <button type="button" onClick={() => onChange({ typography: { ...DEFAULT_TYPOGRAPHY } })}>Letras de fábrica</button>
      </div>
      <Soon text="Una letra para títulos y otra para el texto, grosor de títulos y tamaño del total en la Caja." />
    </>
  );
}

/** Vista previa en vivo con el borrador: la Caja, un ticket y una tarjeta de producto, lado a lado. */
export function AppearancePreview({ draft }: { draft: Appearance }) {
  const { settings } = useSettings();
  const vars = { ...themeToCssVars(draft.theme), ...typographyToCssVars(draft.typography), fontFamily: 'var(--font)', fontSize: 'var(--font-size)' } as CSSProperties;
  const sale = sampleSale();
  const name = draft.businessName.trim() || 'Mi Tienda';
  const ticket = ticketModel(sale, withAppearance(settings, { ...draft, businessName: name }), () => '16/12/26 10:30');
  return (
    <div className="appearance-preview" aria-label="Vista previa">
      <figure className="preview" style={vars}>
        <figcaption className="muted">Caja</figcaption>
        <div className="brand">
          {draft.logo && <img src={draft.logo} alt="" className="logo" />}
          <strong>{name}</strong>
        </div>
        <div className="card">
          {sale.lines.map((l) => (
            <div key={l.productId} className="row">
              <span>{l.quantity} × {l.name}</span>
              <span>{formatPEN(l.lineTotalCents)}</span>
            </div>
          ))}
          <small className="muted">Texto secundario</small>
          <p className="ok" style={{ margin: 0 }}>Venta #12 registrada</p>
          <div className="row end">
            <button type="button">Cancelar</button>
            <button type="button" className="primary">Cobrar {formatPEN(sale.totalCents)}</button>
          </div>
        </div>
      </figure>
      <figure className="preview preview-ticket">
        <figcaption className="muted">Ticket</figcaption>
        <Ticket t={ticket} />
      </figure>
      <figure className="preview" style={vars}>
        <figcaption className="muted">Tarjeta de producto</figcaption>
        <article className="product-card">
          <div className="product-card-photo"><span aria-hidden="true">📦</span></div>
          <div className="product-card-body">
            <strong className="product-card-name">Arroz extra 1 kg</strong>
            <small className="muted">7750000000011</small>
            <div className="row product-card-figures">
              <span className="product-card-price">{formatPEN(480)}</span>
              <span className="muted">Stock 40</span>
            </div>
            <div className="row end">
              <button type="button">Ficha</button>
              <button type="button" className="primary">Edición rápida</button>
            </div>
          </div>
        </article>
      </figure>
    </div>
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
