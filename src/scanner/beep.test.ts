import { describe, expect, it } from 'vitest';
import { BEEPS, beepLength, readScanSound, SCAN_SOUND_KEY, writeScanSound } from './beep';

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

  it('encendido por defecto; apagado solo si se eligió en este equipo', () => {
    const s = memStore();
    expect(readScanSound(s)).toBe(true);
    expect(readScanSound(null)).toBe(true);
    writeScanSound(s, false);
    expect(s.m.get(SCAN_SOUND_KEY)).toBe('off');
    expect(readScanSound(s)).toBe(false);
    writeScanSound(s, true);
    expect(readScanSound(s)).toBe(true);
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(readScanSound(broken)).toBe(true);
    expect(() => writeScanSound(broken, false)).not.toThrow();
  });
});

describe('toda pantalla que escanea pita', () => {
  it('cada componente que usa la cámara o el campo del lector llama a scanFeedback', async () => {
    const fs: { readdirSync(d: URL, o: { recursive: boolean }): string[]; readFileSync(f: URL, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const dir = new URL('../components/', import.meta.url);
    // StackCamera solo dibuja la cámara de la Caja: quien decide si el código sirve (y pita) es CheckoutView.
    const delegates = new Set(['StackCamera.tsx']);
    const files = (fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => f.replace(/\\/g, '/')).filter((f) => f.endsWith('.tsx'));
    const scanners = files.filter((f) => /scanner\/(CameraScanner|ScanInput)'/.test(fs.readFileSync(new URL(f, dir), 'utf8')));
    expect(scanners.length).toBeGreaterThanOrEqual(4);
    const silent = scanners.filter((f) => !delegates.has(f.split('/').pop()!) && !fs.readFileSync(new URL(f, dir), 'utf8').includes('scanFeedback('));
    expect(silent).toEqual([]);
    // El formulario de Productos (lector USB en el campo del código) también.
    expect(fs.readFileSync(new URL('admin/ProductsView.tsx', dir), 'utf8')).toContain('scanFeedback(');
  });
});
