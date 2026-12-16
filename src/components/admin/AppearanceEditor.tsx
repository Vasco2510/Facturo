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
import { COLOR_MODES, DEFAULT_DARK_THEME, DEFAULT_THEME, THEME_LABELS, THEME_PRESETS, normalizeHex, presetOf, resolveColorMode, themeToCssVars, themeWarnings, type Theme } from '../../domain/theme';
import { CASH_BUTTON_OPTIONS, CORNER_OPTIONS, DENSITY_OPTIONS, DEFAULT_STYLE, styleToCssVars, type Style } from '../../domain/style';
import { ticketModel } from '../../domain/ticket';
import { DEFAULT_TYPOGRAPHY, FONT_OPTIONS, HEADING_WEIGHT_OPTIONS, SIZE_OPTIONS, TOTAL_SIZE_OPTIONS, typographyToCssVars, type FontId, type Typography } from '../../domain/typography';
import { Ticket } from '../../print/Ticket';
import { resizeLogo } from '../../settings/resizeLogo';
import { prefersDark } from '../../settings/applyTheme';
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
  // Qué colores se editan y se ven en la vista previa: parte del modo que se ve ahora.
  const [palette, setPalette] = useState<Palette>(() => resolveColorMode(settings.colorMode, prefersDark()));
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
          {section === 'colores' && <ColorsSection draft={draft} onChange={edit} palette={palette} onPalette={setPalette} />}
          {section === 'letras' && <LettersSection draft={draft} onChange={edit} />}
          {section === 'estilo' && <StyleSection draft={draft} onChange={edit} />}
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
        <AppearancePreview draft={draft} palette={palette} />
      </div>
      {error && <p className="error">{error}</p>}
      {notice && !error && <p className="ok">{notice}</p>}
      {changes.length > 0 && <p className="warn-text">Sin guardar: {changes.join(', ')}.</p>}
      <div className="row end">
        <button
          type="button"
          onClick={() => {
            if (!window.confirm('¿Restaurar la apariencia de fábrica? Se quitan el logo, los colores (claros y oscuros), el modo, las letras y el estilo elegidos (el nombre del negocio queda). No se guarda hasta que toques «Guardar».')) return;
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

type Palette = 'claro' | 'oscuro';

function ColorsSection({ draft, onChange, palette, onPalette }: { draft: Appearance; onChange: (p: Partial<Appearance>) => void; palette: Palette; onPalette: (p: Palette) => void }) {
  const key = palette === 'oscuro' ? 'themeDark' : 'theme';
  const theme = draft[key];
  const setTheme = (t: Theme) => onChange({ [key]: t } as Partial<Appearance>);
  const warnings = themeWarnings(theme);
  const chosen = presetOf(draft.theme, draft.themeDark);
  const mode = COLOR_MODES.find((m) => m.id === draft.colorMode) ?? COLOR_MODES[0];
  return (
    <>
      <span className="muted">Temas listos (claro y oscuro): elige uno con un toque y luego ajústalo si quieres</span>
      <div className="theme-presets">
        {THEME_PRESETS.map((p) => {
          const t = palette === 'oscuro' ? p.dark : p.light;
          return (
            <button
              key={p.id}
              type="button"
              className={'theme-preset' + (chosen?.id === p.id ? ' selected' : '')}
              aria-pressed={chosen?.id === p.id}
              title={p.help}
              onClick={() => onChange({ theme: { ...p.light }, themeDark: { ...p.dark } })}
            >
              <span className="theme-swatches" aria-hidden="true">
                {[t.primary, t.accent, t.background, t.text].map((c, i) => (
                  <span key={i} style={{ background: c }} />
                ))}
              </span>
              <span>{p.label}</span>
            </button>
          );
        })}
      </div>
      {!chosen && <small className="muted">Colores ajustados a mano.</small>}
      <span className="muted">Modo</span>
      <div className="methods" role="group" aria-label="Modo claro u oscuro">
        {COLOR_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={draft.colorMode === m.id ? 'selected' : ''}
            aria-pressed={draft.colorMode === m.id}
            onClick={() => {
              onChange({ colorMode: m.id });
              onPalette(resolveColorMode(m.id, prefersDark()));
            }}
          >
            {m.label}
          </button>
        ))}
      </div>
      <small className="muted">{mode.help}</small>
      <div className="tabs small" role="group" aria-label="Colores que editas">
        {(['claro', 'oscuro'] as Palette[]).map((p) => (
          <button key={p} type="button" className={palette === p ? 'selected' : ''} aria-pressed={palette === p} onClick={() => onPalette(p)}>
            {p === 'claro' ? 'Colores claros' : 'Colores oscuros'}
          </button>
        ))}
      </div>
      <div className="colors">
        {(Object.keys(THEME_LABELS) as (keyof Theme)[]).map((k) => (
          <ColorField key={k} label={THEME_LABELS[k]} value={theme[k]} onChange={(v) => setTheme({ ...theme, [k]: v })} />
        ))}
      </div>
      <small className="muted">El texto encima de la cabecera, los botones y los errores se elige solo (blanco u oscuro) para que siempre se lea.</small>
      {warnings.length > 0 && (
        <ul className="warn-text">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="row end">
        <button type="button" onClick={() => setTheme({ ...(palette === 'oscuro' ? DEFAULT_DARK_THEME : DEFAULT_THEME) })}>
          {palette === 'oscuro' ? 'Colores oscuros de fábrica' : 'Colores claros de fábrica'}
        </button>
      </div>
    </>
  );
}

function StyleSection({ draft, onChange }: { draft: Appearance; onChange: (p: Partial<Appearance>) => void }) {
  const style = draft.style;
  const set = (patch: Partial<Style>) => onChange({ style: { ...style, ...patch } });
  return (
    <>
      <StyleGroup title="Esquinas" options={CORNER_OPTIONS} value={style.corners} onPick={(corners) => set({ corners })} />
      <StyleGroup title="Densidad" options={DENSITY_OPTIONS} value={style.density} onPick={(density) => set({ density })} />
      <StyleGroup title="Botones de la Caja" options={CASH_BUTTON_OPTIONS} value={style.cashButtons} onPick={(cashButtons) => set({ cashButtons })} />
      <div className="row end">
        <button type="button" onClick={() => onChange({ style: { ...DEFAULT_STYLE } })}>Estilo de fábrica</button>
      </div>
    </>
  );
}

function StyleGroup<T extends string>({ title, options, value, onPick }: { title: string; options: readonly { id: T; label: string; help: string }[]; value: T; onPick: (id: T) => void }) {
  return (
    <>
      <span className="muted">{title}</span>
      <div className="style-options" role="group" aria-label={title}>
        {options.map((o) => (
          <button key={o.id} type="button" className={value === o.id ? 'selected' : ''} aria-pressed={value === o.id} onClick={() => onPick(o.id)}>
            <span>{o.label}</span>
            <small>{o.help}</small>
          </button>
        ))}
      </div>
    </>
  );
}

function LettersSection({ draft, onChange }: { draft: Appearance; onChange: (p: Partial<Appearance>) => void }) {
  const typography = draft.typography;
  const set = (patch: Partial<Typography>) => onChange({ typography: { ...typography, ...patch } });
  return (
    <>
      <FontGroup title="Letra del texto" value={typography.font} onPick={(font) => set({ font })} />
      <span className="muted">Tamaño del texto</span>
      <div className="methods" role="group" aria-label="Tamaño de letra">
        {SIZE_OPTIONS.map((s) => (
          <button key={s.id} type="button" className={typography.size === s.id ? 'selected' : ''} aria-pressed={typography.size === s.id} style={{ fontSize: s.px }} onClick={() => set({ size: s.id })}>
            {s.label}
          </button>
        ))}
      </div>
      <FontGroup title="Letra de los títulos" value={typography.headingFont} weight={HEADING_WEIGHT_OPTIONS.find((w) => w.id === typography.headingWeight)?.weight} onPick={(headingFont) => set({ headingFont })} />
      <span className="muted">Grosor de los títulos</span>
      <div className="methods" role="group" aria-label="Grosor de los títulos">
        {HEADING_WEIGHT_OPTIONS.map((w) => (
          <button key={w.id} type="button" className={typography.headingWeight === w.id ? 'selected' : ''} aria-pressed={typography.headingWeight === w.id} style={{ fontWeight: w.weight }} onClick={() => set({ headingWeight: w.id })}>
            {w.label}
          </button>
        ))}
      </div>
      <StyleGroup title="Tamaño del total en la Caja" options={TOTAL_SIZE_OPTIONS} value={typography.totalSize} onPick={(totalSize) => set({ totalSize })} />
      <small className="muted">Solo letras que ya vienen en el celular o la computadora: se ven igual sin internet.</small>
      <div className="row end">
        <button type="button" onClick={() => onChange({ typography: { ...DEFAULT_TYPOGRAPHY } })}>Letras de fábrica</button>
      </div>
    </>
  );
}

function FontGroup({ title, value, weight, onPick }: { title: string; value: FontId; weight?: number; onPick: (id: FontId) => void }) {
  return (
    <>
      <span className="muted">{title}</span>
      <div className="font-options" role="group" aria-label={title}>
        {FONT_OPTIONS.map((f) => (
          <button key={f.id} type="button" className={value === f.id ? 'selected' : ''} aria-pressed={value === f.id} style={{ fontFamily: f.stack, fontWeight: weight }} onClick={() => onPick(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
    </>
  );
}

/** Vista previa en vivo con el borrador: la Caja, un ticket y una tarjeta de producto, lado a lado. */
export function AppearancePreview({ draft, palette = 'claro' }: { draft: Appearance; palette?: Palette }) {
  const { settings } = useSettings();
  const theme = palette === 'oscuro' ? draft.themeDark : draft.theme;
  const vars = { ...themeToCssVars(theme), colorScheme: palette === 'oscuro' ? 'dark' : 'light', ...typographyToCssVars(draft.typography), ...styleToCssVars(draft.style), fontFamily: 'var(--font)', fontSize: 'var(--font-size)' } as CSSProperties;
  const sale = sampleSale();
  const name = draft.businessName.trim() || 'Mi Tienda';
  const ticket = ticketModel(sale, withAppearance(settings, { ...draft, businessName: name }), () => '16/12/26 10:30');
  return (
    <div className="appearance-preview" aria-label="Vista previa">
      <figure className="preview cash-preview" style={vars}>
        <figcaption className="muted">Caja ({palette === 'oscuro' ? 'colores oscuros' : 'colores claros'})</figcaption>
        <header>
          <div className="brand">
            {draft.logo && <img src={draft.logo} alt="" className="logo" />}
            <strong>{name}</strong>
          </div>
        </header>
        <div className="card">
          <h2>Venta actual</h2>
          {sale.lines.map((l) => (
            <div key={l.productId} className="row">
              <span>{l.quantity} × {l.name}</span>
              <span>{formatPEN(l.lineTotalCents)}</span>
            </div>
          ))}
          <div className="totals preview-totals">
            <div className="grand">
              <span>Total</span>
              <span>{formatPEN(sale.totalCents)}</span>
            </div>
          </div>
          <small className="muted">Texto secundario</small>
          <p className="ok" style={{ margin: 0 }}>Venta #12 registrada</p>
          <p className="warn-text" style={{ margin: 0 }}>Quedan 2 de Aceite vegetal 1 L</p>
          <p className="error" style={{ margin: 0 }}>Código no encontrado</p>
          <div className="row end">
            <button type="button">Cancelar</button>
            <button type="button" className="primary big">Cobrar {formatPEN(sale.totalCents)}</button>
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
