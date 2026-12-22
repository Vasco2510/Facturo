import { BEEPS, readScanSound, type BeepPlan } from './beep';

let ctx: AudioContext | null = null;

const storage = () => (typeof localStorage === 'undefined' ? null : localStorage);

function play(plan: BeepPlan) {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  const t0 = ctx.currentTime + 0.01;
  for (const tone of plan.tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone.type;
    osc.frequency.value = tone.freq;
    const a = t0 + tone.start;
    const b = a + tone.duration;
    gain.gain.setValueAtTime(0, a);
    gain.gain.linearRampToValueAtTime(plan.volume, a + plan.ramp);
    gain.gain.setValueAtTime(plan.volume, b - plan.ramp);
    gain.gain.linearRampToValueAtTime(0, b);
    osc.connect(gain).connect(ctx.destination);
    osc.start(a);
    osc.stop(b + 0.01);
  }
}

/**
 * Pitido de caja + vibración al leer un código (bloque 191; tonos en ./beep.ts). `ok = false`: código inválido o
 * desconocido. Sin sonido si se apagó en Equipo › Configuración; la vibración queda.
 */
export function scanFeedback(ok = true) {
  const plan = BEEPS[ok ? 'ok' : 'error'];
  try {
    if (readScanSound(storage())) play(plan);
  } catch {
    /* sin audio */
  }
  try {
    navigator.vibrate?.(plan.vibrate);
  } catch {
    /* sin vibración */
  }
}
