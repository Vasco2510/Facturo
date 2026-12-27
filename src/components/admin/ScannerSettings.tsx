import { useEffect, useRef, useState } from 'react';
import { diagnoseScan, normalizeScanner, SCANNER_LIMITS, type KeyStroke, type ScannerDiagnosis, type ScannerSettings, type ScanSuffix } from '../../domain/wedgeScanner';
import { readScannerSettings, writeScannerSettings } from '../../scanner/wedgeListener';
import { SERIAL_BAUD_RATES, serialSupportText } from '../../domain/serialScanner';
import { readSerialMemory, serialApi, serialSecure } from '../../scanner/serialPort';
import { useSerialScanner } from '../../scanner/ScannerContext';

const SUFFIX_LABEL: Record<ScanSuffix, string> = { enter: 'Enter (lo normal)', tab: 'Tab', ninguno: 'Sin final' };

const store = () => (typeof localStorage === 'undefined' ? null : localStorage);

/**
 * Lector de código de barras de pistola o de mesa (bloque 269), en Equipo › Configuración. La configuración es de
 * este equipo (cada caja puede tener un lector distinto). «Probar lector» graba lo que manda el lector y dice qué
 * cambiar (domain/wedgeScanner.ts `diagnoseScan`).
 */
export function ScannerSettingsCard() {
  const [saved, setSaved] = useState<ScannerSettings>(() => readScannerSettings(store()));
  const [form, setForm] = useState<ScannerSettings>(saved);
  const [notice, setNotice] = useState<string | null>(null);
  const [diag, setDiag] = useState<ScannerDiagnosis | null>(null);
  const [typed, setTyped] = useState('');
  const keys = useRef<KeyStroke[]>([]);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (idle.current) clearTimeout(idle.current);
  }, []);

  const save = (next: ScannerSettings, text = 'Guardado en este equipo.') => {
    const clean = normalizeScanner(next);
    writeScannerSettings(store(), clean);
    setSaved(clean);
    setForm(clean);
    setNotice(text);
  };

  const finish = () => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = null;
    const d = diagnoseScan(keys.current, saved);
    keys.current = [];
    setTyped('');
    if (d) setDiag(d);
  };

  const changed = JSON.stringify(form) !== JSON.stringify(saved);
  const num = (k: 'minLength' | 'maxGapMs' | 'quietMs') => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Number(e.target.value) });

  return (
    <section className="card scanner-settings" aria-labelledby="scanner-settings-title">
      <h2 id="scanner-settings-title">Lector de código de barras (pistola o de mesa)</h2>
      <p className="muted">
        El lector por USB escribe el código como un teclado y termina con Enter. Facturo lo reconoce por la velocidad, en
        cualquier pantalla: el código va a la Caja, al inventario o a la ficha que tengas abierta, aunque el cursor esté en
        otro lado. Esto se guarda solo en este equipo.
      </p>
      <form
        className="scanner-form"
        onSubmit={(e) => {
          e.preventDefault();
          save(form);
        }}
      >
        <label className="check">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Escuchar el
          lector en toda la app
        </label>
        <div className="row">
          <label className="field">
            <span>El lector termina con</span>
            <select value={form.suffix} onChange={(e) => setForm({ ...form, suffix: e.target.value as ScanSuffix })}>
              {(Object.keys(SUFFIX_LABEL) as ScanSuffix[]).map((k) => (
                <option key={k} value={k}>
                  {SUFFIX_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Código más corto (caracteres)</span>
            <input type="number" min={SCANNER_LIMITS.minLength[0]} max={SCANNER_LIMITS.minLength[1]} value={form.minLength} onChange={num('minLength')} />
          </label>
          <label className="field">
            <span>Pausa máxima entre teclas (ms)</span>
            <input type="number" min={SCANNER_LIMITS.maxGapMs[0]} max={SCANNER_LIMITS.maxGapMs[1]} value={form.maxGapMs} onChange={num('maxGapMs')} />
          </label>
          {form.suffix === 'ninguno' && (
            <label className="field">
              <span>Fin del código tras (ms sin teclas)</span>
              <input type="number" min={SCANNER_LIMITS.quietMs[0]} max={SCANNER_LIMITS.quietMs[1]} value={form.quietMs} onChange={num('quietMs')} />
            </label>
          )}
        </div>
        <div className="row end">
          {changed && (
            <button type="button" onClick={() => setForm(saved)}>
              Deshacer
            </button>
          )}
          <button type="submit" className="primary" disabled={!changed}>
            Guardar
          </button>
        </div>
      </form>

      <h3>Probar lector</h3>
      <p className="muted">Toca el campo y lee cualquier código de barras con el lector.</p>
      <input
        className="scanner-test"
        aria-label="Prueba del lector: lee un código aquí"
        placeholder="Lee un código aquí"
        autoComplete="off"
        data-scan-field
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Tab') {
            if (!keys.current.length) return;
            e.preventDefault();
            keys.current.push({ key: e.key, at: e.timeStamp });
            finish();
            return;
          }
          keys.current.push({ key: e.key, at: e.timeStamp, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
          // Sin tecla de final: la lectura termina cuando el lector deja de escribir.
          if (idle.current) clearTimeout(idle.current);
          idle.current = setTimeout(finish, 600);
        }}
      />
      {notice && <p className="ok" role="status">{notice}</p>}
      {diag && (
        <div className="scanner-diag" role="status" aria-live="polite">
          <p>
            Leído: <code>{diag.code || '(vacío)'}</code> · {diag.chars} caracteres · terminó con {SUFFIX_LABEL[diag.ended].replace(' (lo normal)', '')} ·{' '}
            {diag.meanGapMs} ms entre teclas (máx. {diag.maxGapMs})
          </p>
          <p>
            {diag.recognized ? 'Facturo lo reconoce como lector.' : 'Con esta configuración Facturo no lo reconoce como lector.'}
            {diag.validGtin ? ' Código de producto válido.' : ''}
          </p>
          <ul>
            {diag.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {Object.keys(diag.suggest).length > 0 && (
            <button type="button" className="primary" onClick={() => save({ ...saved, ...diag.suggest }, 'Se aplicó lo recomendado en este equipo. Vuelve a probar.')}>
              Usar lo recomendado
            </button>
          )}
        </div>
      )}
      <SerialScannerPart />
    </section>
  );
}

/** Lector por puerto serie (bloque 270): para lectores de mesa en modo COM / USB serie. Solo Chrome y Edge en la PC. */
function SerialScannerPart() {
  const serial = useSerialScanner();
  const [baud, setBaud] = useState(() => readSerialMemory().baudRate);
  const support = serialSupportText(!!serialApi(), serialSecure());
  const st = serial?.state ?? { kind: 'sin-conectar' as const };
  return (
    <div className="scanner-serial">
      <h3>Lector por puerto serie (COM)</h3>
      <p className="muted">
        Solo si tu lector de mesa no escribe como teclado (viene en modo «COM» o «USB serie»). Si al probar arriba el código
        aparece, no necesitas esto.
      </p>
      {support || !serial ? (
        <p className="warn-text">{support ?? 'El lector por puerto serie se conecta con la sesión abierta.'}</p>
      ) : (
        <>
          <div className="row">
            <label className="field">
              <span>Velocidad del puerto</span>
              <select value={baud} disabled={st.kind === 'conectado' || st.kind === 'conectando'} onChange={(e) => setBaud(Number(e.target.value))}>
                {SERIAL_BAUD_RATES.map((b) => (
                  <option key={b} value={b}>
                    {b} baudios{b === 9600 ? ' (lo normal)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {st.kind === 'conectado' ? (
              <button type="button" onClick={() => void serial.disconnect()}>
                Desconectar
              </button>
            ) : (
              <button type="button" className="primary" disabled={st.kind === 'conectando'} onClick={() => void serial.connect(baud)}>
                Conectar lector serie
              </button>
            )}
          </div>
          <p role="status" aria-live="polite" className={st.kind === 'error' ? 'error' : st.kind === 'conectado' ? 'ok' : 'muted'}>
            {st.kind === 'sin-conectar' && 'Sin conectar.'}
            {st.kind === 'conectando' && 'Conectando…'}
            {st.kind === 'conectado' && `Conectado: ${st.label} a ${st.baudRate} baudios · ${st.reads === 1 ? '1 lectura' : `${st.reads} lecturas`}. Se reconecta solo al abrir Facturo en este equipo.`}
            {st.kind === 'error' && st.message}
          </p>
        </>
      )}
    </div>
  );
}
