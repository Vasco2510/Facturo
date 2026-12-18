import { useRef, useState } from 'react';
import { readBackup } from '../../data/backup';
import { planUpload, runUpload, summaryText, type UploadPort, type UploadProgress, type UploadSource, type UploadSummary } from '../../data/cloudUpload';

interface Props {
  /** La nube; null = sin conexión configurada. */
  port: UploadPort | null;
  /** Solo el dueño sube datos (lo vuelve a revisar la base). */
  isOwner: boolean;
  /** Los datos de este equipo, tal como están ahora. */
  localSource: () => UploadSource;
}

/**
 * Vitrina › Respaldo › «Subir los datos de este equipo a la nube» (bloque 177). Con el backend Supabase: toma el estado
 * local (o un respaldo `.json`), muestra qué se subirá, lo carga por partes con avance y deja el resumen. La lógica está
 * en `data/cloudUpload.ts`; aquí solo se maneja la pantalla.
 */
export function CloudUploadView({ port, isOwner, localSource }: Props) {
  const [file, setFile] = useState<{ name: string; source: UploadSource; summary: string } | null>(null);
  const [includeSettings, setIncludeSettings] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [summary, setSummary] = useState<UploadSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const stop = useRef(false);

  const source = file?.source ?? (isOwner ? localSource() : null);
  const plan = source ? planUpload(source, { includeSettings }) : [];
  const total = plan.reduce((n, p) => n + p.total, 0);

  async function pickFile(f: File) {
    setMessage(null);
    const res = readBackup(await f.text(), null);
    if ('error' in res) return setMessage(res.error);
    setFile({ name: f.name, source: { ...res.state, photos: res.photos, purchasePhotos: res.purchasePhotos }, summary: res.summary });
    setSummary(null);
  }

  async function start() {
    if (!port || !source || running) return;
    const text = plan.map((p) => `· ${p.total.toLocaleString('es-PE')} ${p.label.toLowerCase()}`).join('\n');
    if (!confirm(`¿Subir a la nube ${file ? `el respaldo «${file.name}»` : 'los datos de este equipo'}?\n\n${text}\n\nLo que ya esté en la nube no se duplica. Conviene tener un respaldo descargado antes de empezar.`)) return;
    stop.current = false;
    setRunning(true);
    setSummary(null);
    setMessage(null);
    const res = await runUpload(source, port, { includeSettings, onProgress: setProgress, shouldStop: () => stop.current });
    setRunning(false);
    setProgress(null);
    setSummary(res);
  }

  return (
    <section>
      <h3>Subir mis datos a la nube</h3>
      {!port ? (
        <p className="muted">Esta app no está conectada a la nube (falta VITE_BACKEND=supabase), así que no hay a dónde subir.</p>
      ) : !isOwner ? (
        <p className="muted">Solo el dueño puede subir los datos a la nube.</p>
      ) : (
        <>
          <p className="muted">
            Lleva a la nube lo que hay en este equipo (productos, ventas con los precios de entonces, kardex, turnos, compras, fiado y fotos)
            o lo de un respaldo. No cambia el stock ni recalcula nada, y se puede repetir: lo que ya está no se duplica. Los usuarios del Equipo no suben: se invitan desde Equipo.
          </p>
          <div className="row">
            <label className="button-like">
              Elegir un respaldo .json…
              <input
                type="file"
                accept="application/json,.json"
                hidden
                disabled={running}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void pickFile(f);
                }}
              />
            </label>
            {file && <button type="button" disabled={running} onClick={() => { setFile(null); setSummary(null); }}>Usar los datos de este equipo</button>}
          </div>
          <p>
            Origen: <b>{file ? `respaldo «${file.name}» (${file.summary})` : 'los datos de este equipo'}</b>
          </p>
          <label>
            <input type="checkbox" checked={includeSettings} disabled={running} onChange={(e) => setIncludeSettings(e.target.checked)} /> También la configuración, la apariencia y las teclas rápidas
          </label>
          {plan.length ? (
            <ul>
              {plan.map((p) => (
                <li key={p.kind}>{p.total.toLocaleString('es-PE')} · {p.label.toLowerCase()}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">No hay nada que subir.</p>
          )}
          <div className="row end">
            {running && <button type="button" onClick={() => { stop.current = true; }}>Detener</button>}
            <button type="button" className="primary" disabled={running || total === 0} onClick={() => void start()}>
              {running ? 'Subiendo…' : 'Subir a la nube'}
            </button>
          </div>
          {progress && (
            <p role="status">
              <progress max={Math.max(1, progress.overallTotal)} value={progress.overallDone} aria-label="Avance de la carga" />{' '}
              {progress.label}: {progress.done.toLocaleString('es-PE')} de {progress.total.toLocaleString('es-PE')} ({progress.overallDone.toLocaleString('es-PE')} de {progress.overallTotal.toLocaleString('es-PE')} en total)
            </p>
          )}
          {summary && (
            <div className={summary.failed || summary.stopped ? 'warn-text' : 'ok'}>
              <pre style={{ whiteSpace: 'pre-wrap' }}>{summaryText(summary)}</pre>
              {summary.kinds.filter((k) => k.errors.length).map((k) => (
                <details key={k.kind}>
                  <summary>{k.label}: {k.failed} con error</summary>
                  <ul>
                    {k.errors.map((e, i) => <li key={i}>{e.id}: {e.message}</li>)}
                    {k.failed > k.errors.length && <li>… y {k.failed - k.errors.length} más</li>}
                  </ul>
                </details>
              ))}
            </div>
          )}
        </>
      )}
      {message && <p className="error">{message}</p>}
    </section>
  );
}
