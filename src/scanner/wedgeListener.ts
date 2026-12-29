import { cleanScannedCode, createWedgeDetector, normalizeScanner, SCANNER_KEY, type ScannerSettings } from '../domain/wedgeScanner';

/**
 * Escucha global del lector de teclado (bloque 268). Una sola escucha en `window` (fase de captura, antes que la
 * pantalla): cuando una ráfaga rápida termina en Enter/Tab (o en silencio, si el lector no manda final),
 *   - frena esa tecla de final, para que no «toque» el botón enfocado (p. ej. «Confirmar venta») ni envíe un formulario;
 *   - deja el campo donde cayeron los caracteres como estaba antes de la ráfaga;
 *   - entrega el código a `onCode`.
 * Un campo marcado con `data-scan-field` (el de la Caja, el de Inventario…) recibe el lector él solo, como siempre.
 */

/** Aviso para que la escucha relea la configuración del equipo. */
export const SCANNER_CHANGED_EVENT = 'pos-scanner-changed';

export function readScannerSettings(store: Pick<Storage, 'getItem'> | null | undefined): ScannerSettings {
  try {
    const raw = store?.getItem(SCANNER_KEY);
    return normalizeScanner(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeScanner(null);
  }
}

export function writeScannerSettings(store: Pick<Storage, 'setItem'> | null | undefined, s: ScannerSettings): void {
  try {
    store?.setItem(SCANNER_KEY, JSON.stringify(normalizeScanner(s)));
  } catch {
    /* sin almacenamiento: vale hasta cerrar */
  }
  try {
    window.dispatchEvent(new Event(SCANNER_CHANGED_EVENT));
  } catch {
    /* fuera del navegador */
  }
}

type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Cómo estaba el campo antes de que el lector escribiera en él. */
interface Before {
  el: Editable;
  value: string;
  selectedIndex: number;
  start: number | null;
  end: number | null;
}

function editableOf(t: EventTarget | null): Editable | null {
  if (typeof HTMLElement === 'undefined' || !(t instanceof HTMLElement)) return null;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return t;
  return null;
}

function snapshot(el: Editable): Before {
  const text = el instanceof HTMLSelectElement ? null : el;
  let start: number | null = null;
  let end: number | null = null;
  try {
    start = text?.selectionStart ?? null;
    end = text?.selectionEnd ?? null;
  } catch {
    /* tipos sin selección (number, email) */
  }
  return { el, value: el.value, selectedIndex: el instanceof HTMLSelectElement ? el.selectedIndex : -1, start, end };
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string, caret: number | null): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  try {
    if (caret != null) el.setSelectionRange(caret, caret);
  } catch {
    /* tipos sin selección */
  }
}

/**
 * Quita del campo lo que escribió el lector (y solo eso) y avisa a React (los campos controlados escuchan
 * `input`/`change`). Lo escrito por la persona antes queda.
 */
export function removeTyped(el: Editable, typed: string, before: Before | null): void {
  if (el instanceof HTMLSelectElement) {
    // La búsqueda por letras de una lista cambia la opción: vuelve a la de antes.
    if (before?.el === el && el.selectedIndex !== before.selectedIndex) {
      el.selectedIndex = before.selectedIndex;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return;
  }
  if (!typed) return;
  const value = el.value;
  let caret: number | null = null;
  try {
    caret = el.selectionStart;
  } catch {
    caret = null;
  }
  if (caret != null && caret >= typed.length && value.slice(caret - typed.length, caret) === typed) {
    setValue(el, value.slice(0, caret - typed.length) + value.slice(caret), caret - typed.length);
    return;
  }
  // Campos sin cursor (number, email): lo último que coincide.
  const at = value.lastIndexOf(typed);
  if (at >= 0) setValue(el, value.slice(0, at) + value.slice(at + typed.length), null);
}

export interface WedgeListenerOptions {
  onCode: (code: string) => void;
  /** Configuración del equipo; por defecto la de `localStorage`. */
  settings?: () => ScannerSettings;
  target?: Window;
}

/** Instala la escucha; devuelve cómo quitarla. */
export function installWedgeListener({ onCode, settings, target = window }: WedgeListenerOptions): () => void {
  const read = settings ?? (() => readScannerSettings(target.localStorage));
  let current = read();
  let detector = createWedgeDetector(current);
  let before: Before | null = null;
  let quiet: ReturnType<typeof setTimeout> | null = null;

  const deliver = (raw: string, where: EventTarget | null) => {
    const el = editableOf(where) ?? before?.el ?? null;
    if (el) removeTyped(el, raw, before);
    before = null;
    const code = cleanScannedCode(raw);
    if (code) onCode(code);
  };

  const onKey = (e: KeyboardEvent) => {
    if (!current.enabled || e.isComposing) return;
    if (e.target instanceof Element && e.target.closest('[data-scan-field]')) {
      // El campo de código ya recibe el lector con su propio Enter.
      detector.reset();
      before = null;
      return;
    }
    const step = detector.feed({ key: e.key, at: e.timeStamp, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
    if (step.kind === 'caracter') {
      if (step.first) {
        const el = editableOf(e.target);
        before = el ? snapshot(el) : null;
      }
      if (current.suffix === 'ninguno') {
        if (quiet) clearTimeout(quiet);
        quiet = setTimeout(() => {
          const got = detector.flush(performance.now());
          if (got) deliver(got.code, document.activeElement);
        }, current.quietMs + 5);
      }
      return;
    }
    if (step.kind === 'codigo') {
      e.preventDefault();
      e.stopImmediatePropagation();
      deliver(step.code, e.target);
      return;
    }
    before = null;
  };

  const onChanged = () => {
    current = read();
    detector = createWedgeDetector(current);
    before = null;
  };

  target.addEventListener('keydown', onKey, true);
  target.addEventListener(SCANNER_CHANGED_EVENT, onChanged);
  return () => {
    target.removeEventListener('keydown', onKey, true);
    target.removeEventListener(SCANNER_CHANGED_EVENT, onChanged);
    if (quiet) clearTimeout(quiet);
  };
}
