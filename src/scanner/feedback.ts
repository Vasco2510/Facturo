import { BEEPS, okSoundSource, readScanSound, SCAN_SAMPLE_FILE, type BeepPlan } from './beep';

let ctx: AudioContext | null = null;
/** La grabación ya decodificada (bloque 220). Se carga una sola vez y se reutiliza en cada lectura. */
let sample: AudioBuffer | null = null;
let loading: Promise<void> | null = null;

const storage = () => (typeof localStorage === 'undefined' ? null : localStorage);

function audio(): AudioContext {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/**
 * Descarga y decodifica el pitido grabado. Se llama al abrir la app (sin tocar el parlante: el navegador deja
 * decodificar antes del primer toque) y otra vez en la primera lectura si falló. Si no se puede, queda el tono.
 */
export function preloadScanSound(): Promise<void> {
  if (sample || typeof window === 'undefined' || typeof fetch === 'undefined') return Promise.resolve();
  loading ??= fetch(import.meta.env.BASE_URL + SCAN_SAMPLE_FILE)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((bytes) => (ctx ??= new AudioContext()).decodeAudioData(bytes))
    .then((buf) => void (sample = buf))
    .catch(() => void (loading = null)); // reintenta en la próxima lectura
  return loading;
}

function playSample(buf: AudioBuffer) {
  const c = audio();
  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(c.destination);
  src.start();
}

function playTones(plan: BeepPlan) {
  const c = audio();
  const t0 = c.currentTime + 0.01;
  for (const tone of plan.tones) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = tone.type;
    osc.frequency.value = tone.freq;
    const a = t0 + tone.start;
    const b = a + tone.duration;
    gain.gain.setValueAtTime(0, a);
    gain.gain.linearRampToValueAtTime(plan.volume, a + plan.ramp);
    gain.gain.setValueAtTime(plan.volume, b - plan.ramp);
    gain.gain.linearRampToValueAtTime(0, b);
    osc.connect(gain).connect(c.destination);
    osc.start(a);
    osc.stop(b + 0.01);
  }
}

/**
 * Pitido de caja + vibración al leer un código (bloques 191 y 220; qué suena en ./beep.ts). `ok = false`: código
 * inválido o desconocido (siempre los dos tonos graves). Sin sonido si se eligió así en Equipo › Configuración; la
 * vibración queda.
 */
export function scanFeedback(ok = true) {
  const plan = BEEPS[ok ? 'ok' : 'error'];
  try {
    const choice = readScanSound(storage());
    if (choice !== 'off') {
      if (!ok) playTones(plan);
      else {
        const source = okSoundSource(choice, sample !== null);
        if (source === 'grabacion' && sample) playSample(sample);
        else playTones(plan);
        if (choice === 'caja' && !sample) void preloadScanSound();
      }
    }
  } catch {
    /* sin audio */
  }
  try {
    navigator.vibrate?.(plan.vibrate);
  } catch {
    /* sin vibración */
  }
}
