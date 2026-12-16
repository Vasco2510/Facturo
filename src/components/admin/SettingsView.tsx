import { QuickKeysEditor } from './QuickKeysEditor';
import { parsePEN } from '../../domain/money';
import { useEffect, useState } from 'react';
import { settingsProblem, type Settings } from '../../domain/settings';
import { useSettings } from '../../settings/SettingsContext';
import { AppearanceEditor } from './AppearanceEditor';
import { ScaleEditor } from './ScaleEditor';

/** Admin › Configuración: datos del negocio que salen en la cabecera y en el ticket. */
export function SettingsView() {
  const { settings, save } = useSettings();
  const [form, setForm] = useState<Settings>(settings);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const goalInput = (c: number | null) => (c == null ? '' : (c / 100).toFixed(2));
  const [goal, setGoal] = useState(() => goalInput(settings.dailyGoalCents));
  const marginInput = (m: number | null) => (m == null ? '' : String(m));
  const [minMargin, setMinMargin] = useState(() => marginInput(settings.minMarginPct));
  useEffect(() => {
    setForm(settings);
    setGoal(goalInput(settings.dailyGoalCents));
    setMinMargin(marginInput(settings.minMarginPct));
  }, [settings]);

  const field = (k: 'businessName' | 'ruc' | 'address' | 'phone' | 'ticketFooter', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...props} />
    </label>
  );

  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        setNotice(null);
        const goalCents = goal.trim() === '' ? null : parsePEN(goal);
        if (goal.trim() !== '' && goalCents == null) return setError('Escribe la meta del día en soles, por ejemplo 1500 o 1500.50');
        const marginText = minMargin.trim().replace(',', '.').replace(/%$/, '').trim();
        const minMarginPct = marginText === '' ? null : Number(marginText);
        if (minMarginPct != null && !Number.isFinite(minMarginPct)) return setError('Escribe el margen mínimo como un número, por ejemplo 15 o 12.5');
        const next = { ...form, dailyGoalCents: goalCents, minMarginPct };
        const problem = settingsProblem(next);
        if (problem) return setError(problem);
        try {
          await save(next);
          setError(null);
          setNotice('Configuración guardada');
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <h2>Datos del negocio</h2>
      {field('businessName', 'Nombre del negocio', { maxLength: 60 })}
      {field('ruc', 'RUC (opcional)', { inputMode: 'numeric', maxLength: 11 })}
      {field('address', 'Dirección (opcional)')}
      {field('phone', 'Teléfono (opcional)', { inputMode: 'tel' })}
      {field('ticketFooter', 'Mensaje al pie del ticket', { maxLength: 200 })}
      <label className="field">
        <span>Meta de venta del día en soles (opcional)</span>
        <input inputMode="decimal" placeholder="Sin meta" value={goal} onChange={(e) => setGoal(e.target.value)} />
      </label>
      <label className="field">
        <span>Margen mínimo en % para avisar en Productos (opcional)</span>
        <input inputMode="decimal" placeholder="Solo avisar lo que se vende a pérdida" value={minMargin} onChange={(e) => setMinMargin(e.target.value)} />
      </label>

      <h2>Teclas rápidas de la caja</h2>
      <QuickKeysEditor value={form.quickKeys} onChange={(quickKeys) => setForm({ ...form, quickKeys })} />

      <h2>Apariencia</h2>
      <p className="muted">Los cambios se ven en la vista previa y se aplican a toda la app al guardar.</p>
      <AppearanceEditor theme={form.theme} businessName={form.businessName || 'Mi Tienda'} onChange={(theme) => setForm({ ...form, theme })} logo={form.logo} onLogoChange={(logo) => setForm({ ...form, logo })} typography={form.typography} onTypographyChange={(typography) => setForm({ ...form, typography })} />

      <h2>Balanza</h2>
      <ScaleEditor value={form.scale} onChange={(scale) => setForm({ ...form, scale })} />
      {error && <p className="error">{error}</p>}
      {notice && !error && <p className="ok">{notice}</p>}
      <div className="row end">
        <button type="button" onClick={() => { setForm(settings); setGoal(goalInput(settings.dailyGoalCents)); setMinMargin(marginInput(settings.minMarginPct)); }}>Deshacer cambios</button>
        <button type="submit" className="primary">Guardar</button>
      </div>
    </form>
  );
}
