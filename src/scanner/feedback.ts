let ctx: AudioContext | null = null;

/** Pitido corto + vibración al leer un código (como en una caja de supermercado). */
export function scanFeedback(ok = true) {
  try {
    ctx ??= new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 1500 : 300;
    gain.gain.value = 0.08;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.08 : 0.25));
  } catch {
    /* sin audio */
  }
  navigator.vibrate?.(ok ? 40 : [80, 40, 80]);
}
