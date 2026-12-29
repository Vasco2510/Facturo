import { useState } from 'react';
import { aiAvailable, safeStorage } from '../../data/aiClient';
import {
  AI_PROVIDER_LABELS,
  readAiSettings,
  readAiUsage,
  usdText,
  writeAiSettings,
  type AiProviderChoice,
  type AiSettings,
} from '../../domain/aiSettings';
import { AI_DEFAULT_MODEL } from '../../domain/aiAssistant';
import { localDayKey } from '../../domain/closing';
import { ShowSecret } from '../PinField';

/**
 * Equipo › Configuración › Asistente (bloque 184; bloque 168: API compatible, tope y contador). Qué asistente completa
 * la ficha en Vitrina › Registrar y ordena los consejos del Almacén. «Sin IA» es el de siempre (reglas, gratis, sin
 * internet). La nube usa la función `ai-proxy` (la clave vive en el servidor). «Otra API compatible» llama desde este
 * equipo a la dirección elegida; su clave queda solo en este equipo. La elección es de este equipo.
 */
export function AssistantSettings() {
  const cloud = aiAvailable();
  const [form, setForm] = useState<AiSettings>(() => readAiSettings(safeStorage()));
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const choices: AiProviderChoice[] = ['ninguna', 'anthropic', 'compatible'];
  const usage = readAiUsage(safeStorage(), localDayKey(new Date().toISOString()).slice(0, 7));
  const c = form.compatible;
  const setC = (patch: Partial<AiSettings['compatible']>) => setForm({ ...form, compatible: { ...c, ...patch } });
  // Los montos se escriben como texto (para poder tipear «0.») y se convierten al guardar.
  const [nums, setNums] = useState(() => ({
    priceIn: String(form.compatible.priceIn), priceOut: String(form.compatible.priceOut),
    cap: String(form.budget.monthlyCapUsd), queries: String(form.budget.maxQueries),
  }));
  const num = (v: string) => (v.trim() === '' ? 0 : Number(v.replace(',', '.')));

  function save() {
    const next: AiSettings = {
      ...form,
      compatible: { ...form.compatible, priceIn: num(nums.priceIn), priceOut: num(nums.priceOut) },
      budget: { monthlyCapUsd: num(nums.cap), maxQueries: num(nums.queries) },
    };
    setForm(next);
    const problem = writeAiSettings(safeStorage(), next);
    setNotice(problem ? null : `Listo: se usa «${AI_PROVIDER_LABELS[form.provider]}»`);
    setError(problem);
  }

  return (
    <section className="card" aria-label="Asistente">
      <h2>Asistente</h2>
      <p className="muted">
        Completa la ficha del producto cuando dictas en Vitrina › Registrar y ordena los consejos del Almacén. Siempre es una
        propuesta: tú revisas y decides; la IA nunca cambia stock, precios ni pedidos. Las cifras salen de la tienda, no de la IA.
        Al asistente solo le llega lo dictado o los hechos del almacén (productos, cantidades y montos), nunca datos de clientes.
        Si no hay internet, se pasó el tope del mes o la IA falla, se usa «Sin IA» y te avisa.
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
      {!cloud && <p className="muted">La IA en la nube necesita la nube (Supabase): con los datos solo en este equipo puedes usar «Sin IA» u otra API.</p>}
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
      {form.provider === 'compatible' && (
        <>
          <label className="field">
            <span>Dirección de la API</span>
            <input value={c.endpoint} maxLength={200} placeholder="https://api.groq.com/openai/v1" inputMode="url" onChange={(e) => setC({ endpoint: e.target.value })} />
          </label>
          <label className="field">
            <span>Modelo</span>
            <input value={c.model} maxLength={100} placeholder="openai/gpt-oss-20b" onChange={(e) => setC({ model: e.target.value })} />
          </label>
          <label className="field">
            <span>Clave de la API (opcional)</span>
            <input type={showKey ? 'text' : 'password'} value={c.apiKey} maxLength={400} autoComplete="off" onChange={(e) => setC({ apiKey: e.target.value })} />
          </label>
          <ShowSecret checked={showKey} onChange={setShowKey} label="Ver clave" />
          <small className="muted">
            La clave queda solo en este equipo (no se sube a la nube ni a los respaldos). Usa una clave con tope de gasto propio en el
            servicio y bórrala si prestas el equipo.
          </small>
          <div className="row">
            <label className="field">
              <span>US$ por millón de tokens (entrada)</span>
              <input inputMode="decimal" value={nums.priceIn} onChange={(e) => setNums({ ...nums, priceIn: e.target.value })} />
            </label>
            <label className="field">
              <span>US$ por millón de tokens (salida)</span>
              <input inputMode="decimal" value={nums.priceOut} onChange={(e) => setNums({ ...nums, priceOut: e.target.value })} />
            </label>
          </div>
          <div className="row">
            <label className="field">
              <span>Tope de gasto al mes (US$)</span>
              <input inputMode="decimal" value={nums.cap} onChange={(e) => setNums({ ...nums, cap: e.target.value })} />
            </label>
            <label className="field">
              <span>Tope de consultas al mes</span>
              <input inputMode="numeric" value={nums.queries} onChange={(e) => setNums({ ...nums, queries: e.target.value })} />
            </label>
          </div>
        </>
      )}
      <p className="muted" role="status">
        Este mes en este equipo: {usage.queries} {usage.queries === 1 ? 'consulta' : 'consultas'} de consejos, gasto estimado {usdText(usage.spentMicroUsd)}.
      </p>
      {error && <p className="error">{error}</p>}
      {notice && !error && <p className="ok">{notice}</p>}
      <div className="row end">
        <button type="button" className="primary" onClick={save}>Guardar</button>
      </div>
    </section>
  );
}
