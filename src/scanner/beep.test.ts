import { describe, expect, it } from 'vitest';
import { PUBLIC_PRECACHE } from '../pwa/serviceWorker';
import { BEEPS, beepLength, okSoundSource, readScanSound, SCAN_SAMPLE_FILE, SCAN_SOUND_KEY, SCAN_SOUNDS, writeScanSound } from './beep';

const nodeFs = 'node:fs';

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe('pitido de caja', () => {
  it('leído: un solo tono agudo y corto, como el lector del supermercado', () => {
    const { tones, volume, ramp } = BEEPS.ok;
    expect(tones).toHaveLength(1);
    expect(tones[0].freq).toBeGreaterThanOrEqual(2400);
    expect(tones[0].freq).toBeLessThanOrEqual(3200);
    expect(tones[0].duration).toBeGreaterThanOrEqual(0.08);
    expect(tones[0].duration).toBeLessThanOrEqual(0.15);
    expect(volume).toBeLessThanOrEqual(0.2);
    expect(ramp).toBeLessThan(tones[0].duration / 4); // sin chasquido, pero sin perder el «clic» del tono
  });

  it('problema: dos tonos graves que no se confunden con el de leído y no se enciman', () => {
    const { tones } = BEEPS.error;
    expect(tones).toHaveLength(2);
    for (const t of tones) expect(t.freq).toBeLessThan(BEEPS.ok.tones[0].freq / 4);
    expect(tones[1].start).toBeGreaterThanOrEqual(tones[0].start + tones[0].duration);
    expect(beepLength(BEEPS.error)).toBeGreaterThan(beepLength(BEEPS.ok));
    expect(beepLength(BEEPS.error)).toBeLessThan(0.5);
  });

  it('por defecto la grabación de caja; lo guardado antes (on/off) se lee igual', () => {
    const s = memStore();
    expect(readScanSound(s)).toBe('caja');
    expect(readScanSound(null)).toBe('caja');
    s.m.set(SCAN_SOUND_KEY, 'on');
    expect(readScanSound(s)).toBe('caja');
    s.m.set(SCAN_SOUND_KEY, 'off');
    expect(readScanSound(s)).toBe('off');
    writeScanSound(s, 'agudo');
    expect(s.m.get(SCAN_SOUND_KEY)).toBe('agudo');
    expect(readScanSound(s)).toBe('agudo');
    s.m.set(SCAN_SOUND_KEY, 'cualquier-cosa');
    expect(readScanSound(s)).toBe('caja');
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(readScanSound(broken)).toBe('caja');
    expect(() => writeScanSound(broken, 'off')).not.toThrow();
  });

  it('toca la grabación solo si está lista; si no, el tono; apagado, nada', () => {
    expect(okSoundSource('caja', true)).toBe('grabacion');
    expect(okSoundSource('caja', false)).toBe('tono');
    expect(okSoundSource('agudo', true)).toBe('tono');
    expect(okSoundSource('off', true)).toBe('nada');
    expect(SCAN_SOUNDS.map((x) => x.id)).toEqual(['caja', 'agudo', 'off']);
  });

  it('el archivo grabado existe en public/, es un WAV corto y el service worker lo guarda', async () => {
    const fs: { readFileSync(f: URL): Uint8Array } = await import(/* @vite-ignore */ nodeFs);
    const wav = fs.readFileSync(new URL(`../../public/${SCAN_SAMPLE_FILE}`, import.meta.url));
    expect(String.fromCharCode(...wav.slice(0, 4)), 'cabecera RIFF').toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const rate = view.getUint32(24, true), bytesPerSec = view.getUint32(28, true);
    const seconds = view.getUint32(40, true) / bytesPerSec;
    expect(rate).toBe(44100);
    expect(seconds).toBeGreaterThan(0.08);
    expect(seconds).toBeLessThan(0.4); // corto: no tapa el siguiente producto
    expect(wav.length).toBeLessThan(40_000);
    expect(PUBLIC_PRECACHE).toContain(SCAN_SAMPLE_FILE);
  });
});
