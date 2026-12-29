import { QuickKeysEditor } from './QuickKeysEditor';
import { parsePEN } from '../../domain/money';
import { lazy, Suspense, useEffect, useState } from 'react';
import { settingsProblem, type Settings } from '../../domain/settings';
import { useSettings } from '../../settings/SettingsContext';
import { useSession } from '../../session/SessionContext';
import { ScaleEditor } from './ScaleEditor';
import { AssistantSettings } from './AssistantSettings';
import { OpenAccessCard } from './OpenAccessCard';
import { ScanSoundSettings } from './ScanSoundSettings';
import { ScannerSettingsCard } from './ScannerSettings';
import { RememberSessionSettings } from './RememberSessionSettings';
import { LOOKUP_NOTICE } from '../../domain/productLookup';
import { cleanYape, YAPE_NOTICE } from '../../domain/yapeQr';
import { decodeQrFromFile } from '../../scanner/decodeImage';
import { YapeInboxSettings } from './YapeInboxSettings';
import { PageHeader } from '../facturo';
import { Ico } from '../Ico';

const YapePanel = lazy(() => import('../YapePanel'));

/** Equipo › Configuración: datos del negocio que salen en la cabecera y en el ticket. */
export function SettingsView() {
  const { settings, save } = useSettings();
  const me = useSession().user;
  const [form, setForm] = useState<Settings>(settings);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [yapeNote, setYapeNote] = useState<string | null>(null);
  const goalInput = (c: number | null) => (c == null ? '' : (c / 100).toFixed(2));
  const [goal, setGoal] = useState(() => goalInput(settings.dailyGoalCents));
  const marginInput = (m: number | null) => (m == null ? '' : String(m));
  const [minMargin, setMinMargin] = useState(() => marginInput(settings.minMarginPct));
  useEffect(() => {
    setForm(settings);
    setGoal(goalInput(settings.dailyGoalCents));
    setMinMargin(marginInput(settings.minMarginPct));
  }, [settings]);

  const field = (k: 'businessName' | 'ruc' | 'address' | 'phone', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...props} />
    </label>
  );

  return (
    <>
    <PageHeader
      title="Configuración"
      description="Primero lo del negocio (se guarda con «Guardar»); abajo, lo que se elige en cada equipo."
    />
    <form
      className="card settings-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setNotice(null);
        const goalCents = goal.trim() === '' ? null : parsePEN(goal);
        if (goal.trim() !== '' && goalCents == null) return setError('Escribe la meta del día en soles, por ejemplo 1500 o 1500.50');
        const marginText = minMargin.trim().replace(',', '.').replace(/%$/, '').trim();
        const minMarginPct = marginText === '' ? null : Number(marginText);
        if (minMarginPct != null && !Number.isFinite(minMarginPct)) return setError('Escribe el margen mínimo como un número, por ejemplo 15 o 12.5');
        const next = { ...form, dailyGoalCents: goalCents, minMarginPct, yape: cleanYape(form.yape) };
        const problem = settingsProblem(next);
        if (problem) return setError(problem);
        try {
          await save(next, me?.name);
          setError(null);
          setNotice('Configuración guardada');
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      {/* Bloque 213: secciones plegables (antes un formulario largo de corrido); «Datos del negocio» abierta. */}
      <details className="settings-section" open>
      <summary><h2>Datos del negocio</h2></summary>
      {field('businessName', 'Nombre del negocio', { maxLength: 60 })}
      <small className="muted">Es el mismo dato de Vitrina › Apariencia › Marca: sale en el ticket y en la cabecera (allí también puedes poner un nombre corto solo para la cabecera, en Textos).</small>
      {field('ruc', 'RUC (opcional)', { inputMode: 'numeric', maxLength: 11 })}
      {field('address', 'Dirección (opcional)')}
      {field('phone', 'Teléfono (opcional)', { inputMode: 'tel' })}
      <label className="field">
        <span>Meta de venta del día en soles (opcional)</span>
        <input inputMode="decimal" placeholder="Sin meta" value={goal} onChange={(e) => setGoal(e.target.value)} />
      </label>
      <label className="field">
        <span>Margen mínimo en % para avisar en Productos (opcional)</span>
        <input inputMode="decimal" placeholder="Solo avisar lo que se vende a pérdida" value={minMargin} onChange={(e) => setMinMargin(e.target.value)} />
      </label>
      <p className="muted">El logo, los colores, las letras y los textos (saludo de la Caja, mensajes del ticket, nombres de los módulos) se cambian en Vitrina › Apariencia.</p>
      </details>

      <details className="settings-section">
      <summary><h2>Teclas rápidas de la caja</h2></summary>
      <QuickKeysEditor value={form.quickKeys} onChange={(quickKeys) => setForm({ ...form, quickKeys })} />
      </details>

      <details className="settings-section">
      <summary><h2>Balanza</h2></summary>
      <ScaleEditor value={form.scale} onChange={(scale) => setForm({ ...form, scale })} />
      </details>
      <details className="settings-section">
      <summary><h2>Base pública de productos</h2></summary>
      <label className="row">
        <input type="checkbox" checked={form.lookup.enabled} onChange={(e) => setForm({ ...form, lookup: { ...form.lookup, enabled: e.target.checked } })} />
        <span>Buscar en Open Food Facts los códigos que no tengo (apagado por defecto)</span>
      </label>
      <small className="muted">{LOOKUP_NOTICE}</small>
      <label className="row">
        <input type="checkbox" checked={form.lookup.usePhoto} disabled={!form.lookup.enabled} onChange={(e) => setForm({ ...form, lookup: { ...form.lookup, usePhoto: e.target.checked } })} />
        <span>Ofrecer también su foto (solo se descarga si la confirmas al registrar; licencia CC BY-SA)</span>
      </label>
      </details>
      <details className="settings-section" open={!!form.yape.qrText || !!form.yape.phone}>
      <summary><h2>Cobro con Yape</h2></summary>
      <small className="muted">{YAPE_NOTICE}</small>
      {/* Bloque 213 (T6): botón propio en español; el selector nativo decía «Choose File / No file chosen». */}
      <label className="file-button">
        <span className="file-button-face"><Ico name="camara" /> {form.yape.qrText ? 'Cambiar la foto del QR' : 'Elegir foto del QR'}</span>
        <span className="sr-only">Foto o captura de tu QR de Yape</span>
        <input
          className="sr-only"
          type="file"
          accept="image/*"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setYapeNote('Leyendo el QR…');
            const text = await decodeQrFromFile(file);
            if (!text) return setYapeNote('No se encontró un QR en esa imagen. Prueba con una captura más nítida, sin recortar el código.');
            setForm((f) => ({ ...f, yape: { ...f.yape, qrText: text } }));
            setYapeNote('QR leído. Revisa la vista previa y toca «Guardar».');
          }}
        />
      </label>
      {yapeNote && <p className="muted" role="status">{yapeNote}</p>}
      <div className="row">
        <label className="field">
          <span>Celular de Yape</span>
          <input inputMode="tel" placeholder="987 654 321" value={form.yape.phone} onChange={(e) => setForm({ ...form, yape: { ...form.yape, phone: e.target.value } })} />
        </label>
        <label className="field">
          <span>Titular (como sale en Yape)</span>
          <input value={form.yape.holder} maxLength={60} onChange={(e) => setForm({ ...form, yape: { ...form.yape, holder: e.target.value } })} />
        </label>
      </div>
      {form.yape.qrText && (
        <div className="yape-preview">
          <Suspense fallback={null}>
            <YapePanel yape={cleanYape(form.yape)} amountText="S/ 0.00" />
          </Suspense>
          <button type="button" onClick={() => { setForm({ ...form, yape: { ...form.yape, qrText: '' } }); setYapeNote(null); }}>Quitar el QR</button>
        </div>
      )}
      </details>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && !error && <p className="ok" role="status">{notice}</p>}
      <div className="row end settings-save">
        <button type="button" onClick={() => { setForm(settings); setGoal(goalInput(settings.dailyGoalCents)); setMinMargin(marginInput(settings.minMarginPct)); }}>Deshacer cambios</button>
        <button type="submit" className="primary">Guardar</button>
      </div>
    </form>
    <h2 className="settings-device-title">En este equipo</h2>
    <p className="muted">Lo de aquí abajo se guarda solo en este equipo (otro celular o PC puede elegir distinto).</p>
    <YapeInboxSettings />
    <ScannerSettingsCard />
    <ScanSoundSettings />
    <RememberSessionSettings />
    <AssistantSettings />
    <OpenAccessCard />
    </>
  );
}
