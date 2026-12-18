import { useState } from 'react';
import { aiAvailable, safeStorage } from '../../data/aiClient';
import {
  AI_PROVIDER_LABELS,
  readAiSettings,
  writeAiSettings,
  type AiProviderChoice,
  type AiSettings,
} from '../../domain/aiSettings';
import { AI_DEFAULT_MODEL } from '../../domain/aiAssistant';

/**
 * Equipo › Configuración › Asistente (bloque 184): qué asistente completa la ficha en Vitrina › Registrar. «Sin IA» es
 * el de siempre (reglas del dictado, gratis, sin internet). «Anthropic» usa la función `ai-proxy` de Supabase: solo con
 * la nube, y la clave vive en el servidor, no aquí. La elección es de este equipo.
 */
export function AssistantSettings() {
  const cloud = aiAvailable();
  const [form, setForm] = useState<AiSettings>(() => readAiSettings(safeStorage()));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const choices: AiProviderChoice[] = ['ninguna', 'anthropic'];

  function save() {
    const problem = writeAiSettings(safeStorage(), form);
    setNotice(problem ? null : form.provider === 'ninguna' ? 'Listo: se usa «Sin IA»' : 'Listo: se usa la IA de Anthropic');
    setError(problem);
  }

  return (
    <section className="card" aria-label="Asistente">
      <h2>Asistente</h2>
      <p className="muted">
        Completa la ficha del producto cuando dictas en Vitrina › Registrar. Siempre es una propuesta: tú revisas cada campo.
        Al asistente solo le llega lo que dictaste, el código del producto y los nombres de tus categorías y proveedores
        (nunca clientes ni ventas). Si no hay internet, se pasó el tope del mes o la IA falla, se usa «Sin IA» y te avisa.
      </p>
      {choices.map((id) => (
        <label key={id} className="row">
          <input
            type="radio"
            name="ai-provider"
            checked={form.provider === id}
            disabled={id === 'anthropic' && !cloud}
            onChange={() => setForm({ ...form, provider: id })}
          />
          <span>{AI_PROVIDER_LABELS[id]}</span>
        </label>
      ))}
      {!cloud && <p className="muted">La IA de Anthropic necesita la nube (Supabase): con los datos solo en este equipo se usa «Sin IA».</p>}
      {cloud && form.provider === 'anthropic' && (
        <>
          <label className="field">
            <span>Modelo</span>
            <input value={form.model} maxLength={60} placeholder={AI_DEFAULT_MODEL} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          </label>
          <small className="muted">
            Por defecto {AI_DEFAULT_MODEL} (el más barato). La función del servidor solo acepta los modelos que el dueño le permitió, y
            tiene un tope mensual de consultas por negocio.
          </small>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {notice && !error && <p className="ok">{notice}</p>}
      <div className="row end">
        <button type="button" className="primary" onClick={save}>Guardar</button>
      </div>
    </section>
  );
}
