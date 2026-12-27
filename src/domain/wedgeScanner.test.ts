import { describe, expect, it } from 'vitest';
import { DEFAULT_SCANNER, cleanScannedCode, createWedgeDetector, diagnoseScan, normalizeScanner, type KeyStroke, type ScanStep } from './wedgeScanner';

/** Teclas de un texto, una cada `gap` ms desde `start`. */
function strokes(text: string, gap: number, start = 1000): KeyStroke[] {
  return [...text].map((key, i) => ({ key, at: start + i * gap }));
}

function run(keys: KeyStroke[], settings = DEFAULT_SCANNER): ScanStep[] {
  const d = createWedgeDetector(settings);
  return keys.map((k) => d.feed(k));
}

describe('detector del lector de teclado (bloque 268)', () => {
  it('un lector (5 ms entre teclas) + Enter entrega el código y pide frenar el Enter', () => {
    const keys = strokes('7751271012345', 5);
    const steps = run([...keys, { key: 'Enter', at: keys.at(-1)!.at + 6 }]);
    expect(steps.slice(0, -1).every((s) => s.kind === 'caracter')).toBe(true);
    expect(steps[0]).toEqual({ kind: 'caracter', first: true });
    expect(steps.at(-1)).toMatchObject({ kind: 'codigo', code: '7751271012345', chars: 13, ended: 'enter' });
  });

  it('una persona (150 ms entre teclas) + Enter no es un código: el Enter sigue su camino', () => {
    const keys = strokes('7751271012345', 150);
    const steps = run([...keys, { key: 'Enter', at: keys.at(-1)!.at + 150 }]);
    expect(steps.at(-1)).toEqual({ kind: 'pasa' });
  });

  it('una traba suelta del equipo (90 ms) en medio del código no lo corta; una persona rápida (70 ms parejo) no es lector', () => {
    const keys = strokes('7751271012345', 5).map((k, i) => (i >= 6 ? { ...k, at: k.at + 90 } : k));
    expect(run([...keys, { key: 'Enter', at: keys.at(-1)!.at + 5 }]).at(-1)).toMatchObject({ kind: 'codigo', code: '7751271012345' });
    const fast = strokes('7751271012345', 70);
    expect(run([...fast, { key: 'Enter', at: fast.at(-1)!.at + 70 }]).at(-1)).toEqual({ kind: 'pasa' });
  });

  it('lo que una persona escribió justo antes (pausas largas) se recorta del principio del código', () => {
    const typed = strokes('ab', 90, 0); // 0, 90
    const scan = strokes('75012345', 5, 180); // 90 ms después de la «b»
    const steps = run([...typed, ...scan, { key: 'Enter', at: 220 }]);
    expect(steps.at(-1)).toMatchObject({ kind: 'codigo', code: '75012345', chars: 8 });
  });

  it('si el primer dígito del lector llegó tarde (equipo trabado), el corte que deja un código válido gana', () => {
    // «a» de la persona, luego el lector: «2» llega 120 ms después y el «0» siguiente 90 ms después (traba).
    const keys: KeyStroke[] = [{ key: 'a', at: 0 }, { key: '2', at: 120 }, ...strokes('000000000015', 5, 210)];
    const steps = run([...keys, { key: 'Enter', at: keys.at(-1)!.at + 5 }]);
    expect(steps.at(-1)).toMatchObject({ kind: 'codigo', code: '2000000000015', chars: 13 });
  });

  it('muy corto no es código; Enter solo tampoco', () => {
    const keys = strokes('123', 5);
    expect(run([...keys, { key: 'Enter', at: 1020 }]).at(-1)).toEqual({ kind: 'pasa' });
    expect(run([{ key: 'Enter', at: 10 }])).toEqual([{ kind: 'pasa' }]);
  });

  it('lo que la persona escribió antes no se pega al código: una pausa larga empieza una ráfaga nueva', () => {
    const typed = strokes('ab', 200, 0); // persona
    const scan = strokes('75012345', 4, 2000); // lector
    const steps = run([...typed, ...scan, { key: 'Enter', at: 2040 }]);
    expect(steps[2]).toEqual({ kind: 'caracter', first: true });
    expect(steps.at(-1)).toMatchObject({ kind: 'codigo', code: '75012345', chars: 8 });
  });

  it('Shift (mayúsculas del lector) no corta; Ctrl o una flecha sí', () => {
    const d = createWedgeDetector();
    for (const k of strokes('ABC', 4)) {
      expect(d.feed({ key: 'Shift', at: k.at - 1 })).toEqual({ kind: 'pasa' });
      d.feed(k);
    }
    for (const k of strokes('123', 4, 1012)) d.feed(k);
    expect(d.feed({ key: 'Enter', at: 1030 })).toMatchObject({ kind: 'codigo', code: 'ABC123' });
    for (const k of strokes('123456', 4)) d.feed(k);
    d.feed({ key: 'ArrowDown', at: 1030 });
    expect(d.pending()).toBe(0);
    for (const k of strokes('123456', 4)) d.feed(k);
    d.feed({ key: 'v', at: 1030, ctrl: true });
    expect(d.pending()).toBe(0);
  });

  it('Tab termina solo si el lector está programado con Tab', () => {
    const keys = strokes('75012345', 4);
    const tab = { key: 'Tab', at: 1040 };
    expect(run([...keys, tab]).at(-1)).toEqual({ kind: 'pasa' });
    expect(run([...keys, tab], { ...DEFAULT_SCANNER, suffix: 'tab' }).at(-1)).toMatchObject({ kind: 'codigo', ended: 'tab' });
  });

  it('sin final: el código sale tras la pausa (y no antes); una persona no', () => {
    const s = { ...DEFAULT_SCANNER, suffix: 'ninguno' as const };
    const d = createWedgeDetector(s);
    for (const k of strokes('75012345', 4)) d.feed(k);
    expect(d.flush(1028 + 50)).toBeNull();
    expect(d.flush(1028 + s.quietMs)).toMatchObject({ code: '75012345', chars: 8 });
    expect(d.pending()).toBe(0);
    const p = createWedgeDetector(s);
    for (const k of strokes('75012345', 200)) p.feed(k);
    expect(p.flush(10_000)).toBeNull();
    expect(p.pending()).toBe(0);
  });

  it('un Enter que llega tarde después del código no lo entrega', () => {
    const keys = strokes('75012345', 4);
    expect(run([...keys, { key: 'Enter', at: 1028 + 500 }]).at(-1)).toEqual({ kind: 'pasa' });
  });

  it('la configuración guardada se limpia: lo desconocido o fuera de rango toma límites o fábrica', () => {
    expect(normalizeScanner(null)).toEqual(DEFAULT_SCANNER);
    expect(normalizeScanner({ enabled: false, suffix: 'tab', minLength: 1, maxGapMs: 9999, quietMs: 'x' })).toEqual({
      enabled: false,
      suffix: 'tab',
      minLength: 3,
      maxGapMs: 150,
      quietMs: DEFAULT_SCANNER.quietMs,
    });
    expect(normalizeScanner({ suffix: 'f' }).suffix).toBe('enter');
  });

  it('el código se limpia de caracteres de control y espacios', () => {
    expect(cleanScannedCode(' 775\u0002123\r')).toBe('775123');
  });
});

describe('probar el lector (bloque 269)', () => {
  const end = (keys: KeyStroke[], key: string, after = 5) => [...keys, { key, at: keys.at(-1)!.at + after }];

  it('un lector bien configurado: todo bien, código válido, sin cambios', () => {
    const d = diagnoseScan(end(strokes('7751271012345', 4), 'Enter'), DEFAULT_SCANNER)!;
    expect(d).toMatchObject({ code: '7751271012345', ended: 'enter', chars: 13, meanGapMs: 4, recognized: true, validGtin: false, suggest: {} });
    const ok = diagnoseScan(end(strokes('2000000000015', 4), 'Enter'), DEFAULT_SCANNER)!;
    expect(ok.validGtin).toBe(true);
    expect(ok.notes).toEqual(['Todo bien: el lector funciona con esta configuración.']);
  });

  it('el dígito de control que no cuadra se avisa', () => {
    const d = diagnoseScan(end(strokes('2000000000016', 4), 'Enter'), DEFAULT_SCANNER)!;
    expect(d.notes.join(' ')).toMatch(/dígito de control no cuadra/);
  });

  it('termina con Tab o sin final: lo recomienda', () => {
    const tab = diagnoseScan(end(strokes('2000000000015', 4), 'Tab'), DEFAULT_SCANNER)!;
    expect(tab.ended).toBe('tab');
    expect(tab.suggest).toEqual({ suffix: 'tab' });
    const none = diagnoseScan(strokes('2000000000015', 4), DEFAULT_SCANNER)!;
    expect(none.suggest).toEqual({ suffix: 'ninguno' });
    expect(none.notes.join(' ')).toMatch(/Sin final/);
  });

  it('un lector lento (o un PC lento): sube el margen y con eso sí lo reconoce', () => {
    const d = diagnoseScan(end(strokes('2000000000015', 70), 'Enter'), DEFAULT_SCANNER)!;
    expect(d.suggest.maxGapMs).toBe(105);
    expect(d.recognized).toBe(true);
  });

  it('a mano (200 ms) no se toma como lector ni se sugiere un margen enorme', () => {
    const d = diagnoseScan(end(strokes('2000000000015', 200), 'Enter'), DEFAULT_SCANNER)!;
    expect(d.recognized).toBe(false);
    expect(d.suggest.maxGapMs).toBeUndefined();
    expect(d.notes[0]).toMatch(/escrito a mano/);
  });

  it('idioma del teclado distinto y códigos cortos', () => {
    const layout = diagnoseScan(end(strokes("ABC'123", 4), 'Enter'), DEFAULT_SCANNER)!;
    expect(layout.notes.join(' ')).toMatch(/otro idioma de teclado/);
    const short = diagnoseScan(end(strokes('1234', 4), 'Enter'), DEFAULT_SCANNER)!;
    expect(short.suggest).toEqual({ minLength: 4 });
    expect(short.recognized).toBe(true);
  });

  it('sin caracteres no hay diagnóstico', () => {
    expect(diagnoseScan([{ key: 'Enter', at: 1 }], DEFAULT_SCANNER)).toBeNull();
  });
});
