import { useMemo, useRef, useState } from 'react';
import { createAssistant } from '../../data/aiClient';
import { dictationGuide, formPatchFromDraft, type FormDictationPatch } from '../../domain/dictationGuide';
import { parseProductDictation } from '../../domain/productDictation';
import { appendDictation } from '../../domain/productRegister';
import { speechSupported, startDictation } from '../../speech/recognition';
import { DictationGuide } from './DictationGuide';
import { Ico } from '../Ico';

/**
 * 🎤 Dictar en el formulario de Vitrina › Productos (bloque 192): se habla, se ve lo entendido con la guía, y «Llenar
 * el formulario» trae solo lo dicho (con «Sin IA» o la IA de Equipo › Configuración › Asistente). Nada se guarda solo:
 * la persona revisa el formulario y toca Guardar (docs/UX.md, Shneiderman 7).
 */
export function DictationPanel({ categories, suppliers, code, speech, onFill, onClose }: {
  categories: readonly string[];
  suppliers: readonly { id: string; name: string }[];
  /** Código ya escrito en el formulario (la IA lo usa como pista). */
  code?: string;
  /** Solo para pruebas: forzar si hay reconocimiento de voz. */
  speech?: boolean;
  onFill: (patch: FormDictationPatch, notes: string[]) => void;
  onClose: () => void;
}) {
  const hasSpeech = useMemo(() => speech ?? speechSupported(), [speech]);
  const assistant = useMemo(() => createAssistant(), []);
  const [text, setText] = useState('');
  const [interim, setInterim] = useState('');
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filling, setFilling] = useState(false);
  const handle = useRef<{ stop: () => void } | null>(null);
  const ctx = { categories, suppliers };
  const guide = useMemo(() => dictationGuide(text.trim() ? parseProductDictation(text, ctx) : null, ['expiry']), [text, categories, suppliers]);

  function stop() {
    handle.current?.stop();
    handle.current = null;
    setListening(false);
    setInterim('');
  }

  function listen() {
    if (listening) return stop();
    setError(null);
    const base = text;
    const h = startDictation({
      onText: (final, partial) => { setText(appendDictation(base, final)); setInterim(partial); },
      onError: (msg) => setError(msg),
      onEnd: () => { handle.current = null; setListening(false); setInterim(''); },
    });
    if (h) { handle.current = h; setListening(true); }
  }

  async function fill() {
    stop();
    setFilling(true);
    try {
      const r = assistant.usesAi
        ? await assistant.completeProduct(text, { ...ctx, ...(code && /^\d{8,14}$/.test(code) ? { code } : {}) })
        : { draft: parseProductDictation(text, ctx), notice: undefined };
      const { patch, notes } = formPatchFromDraft(r.draft);
      onFill(patch, r.notice ? [r.notice, ...notes] : notes);
    } finally {
      setFilling(false);
    }
  }

  return (
    <div className="dictation-panel card inset" aria-label="Dictar el producto">
      <DictationGuide guide={guide} />
      {!hasSpeech && <p className="warn-text">Este navegador no reconoce voz: toca el cuadro y usa el micrófono del teclado, o escribe.</p>}
      <label className="field">
        Lo dictado (puedes corregirlo)
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Dicta o escribe aquí" />
      </label>
      {listening && <p className="reg-interim" aria-live="polite"><Ico name="microfono" /> {interim || 'Escuchando…'}</p>}
      {error && <p className="error">{error}</p>}
      <small className="muted">Asistente: {assistant.label}</small>
      <div className="row wrap">
        <button type="button" onClick={() => { stop(); onClose(); }}>Cerrar</button>
        {hasSpeech && (
          <button type="button" className={`reg-mic${listening ? ' listening' : ''}`} onClick={listen}>{listening ? '■ Parar' : <><Ico name="microfono" /> Hablar</>}</button>
        )}
        <button type="button" className="primary" onClick={() => void fill()} disabled={!text.trim() || filling}>
          {filling ? 'Pensando…' : assistant.usesAi ? <><Ico name="ia" /> Llenar con IA</> : 'Llenar el formulario'}
        </button>
      </div>
    </div>
  );
}
