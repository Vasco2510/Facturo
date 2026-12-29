/**
 * Lector de código de barras por puerto serie (bloque 270). Algunos lectores de mesa (y las pistolas en modo «COM» o
 * «USB serie virtual») no escriben como teclado: mandan el código por un puerto serie, una línea por lectura. Chrome y
 * Edge en la PC pueden leer ese puerto (Web Serial). Este módulo es puro: corta lo que llega en códigos.
 */

export interface SerialConfig {
  /** Velocidad del puerto; casi todos los lectores vienen en 9600. */
  baudRate: number;
}

export const SERIAL_BAUD_RATES = [9600, 19200, 38400, 57600, 115200] as const;
export const DEFAULT_SERIAL: SerialConfig = { baudRate: 9600 };

/** Llave de este equipo: si hay un lector serie para reconectar al abrir la app, y a qué velocidad. */
export const SERIAL_KEY = 'pos-app/scanner-serial';

export interface SerialMemory {
  /** Se conectó un lector serie en este equipo: al abrir la app se reconecta solo (el navegador ya dio permiso). */
  auto: boolean;
  baudRate: number;
}

export function normalizeSerialMemory(raw: unknown): SerialMemory {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof SerialMemory, unknown>>;
  const baud = SERIAL_BAUD_RATES.find((b) => b === r.baudRate) ?? DEFAULT_SERIAL.baudRate;
  return { auto: r.auto === true, baudRate: baud };
}

/** Un código no pasa de esto: lo más largo (GS1 DataMatrix, QR) cabe; más es ruido del puerto. */
export const MAX_SERIAL_CODE = 512;

/**
 * Corta el texto que llega por el puerto en códigos. Cada lectura termina en CR, LF o CR+LF (o ETX); los pedazos
 * pueden llegar partidos en varios trozos. Se quitan los caracteres de control (STX y otros prefijos del lector).
 */
export function createLineSplitter(): { push(chunk: string): string[]; pending(): string } {
  let buffer = '';
  return {
    pending: () => buffer,
    push(chunk) {
      buffer += chunk;
      const out: string[] = [];
      const parts = buffer.split(/\r\n|\r|\n|\u0003/);
      buffer = parts.pop() ?? '';
      if (buffer.length > MAX_SERIAL_CODE) buffer = '';
      for (const p of parts) {
        const code = p.replace(/[\u0000-\u001f\u007f]/g, '').trim();
        if (code && code.length <= MAX_SERIAL_CODE) out.push(code);
      }
      return out;
    },
  };
}

/** Qué decirle a la persona según el navegador. */
export function serialSupportText(supported: boolean, secure: boolean): string | null {
  if (!secure) return 'Los puertos serie solo funcionan con la app abierta en https (la dirección publicada) o en localhost.';
  if (!supported) {
    return 'Este navegador no puede usar puertos serie. Abre Facturo en Chrome o Edge en la PC, o programa el lector en modo teclado (USB HID), que funciona en cualquier navegador.';
  }
  return null;
}

/** Texto del estado de la conexión. */
export type SerialState =
  | { kind: 'sin-conectar' }
  | { kind: 'conectando' }
  | { kind: 'conectado'; label: string; baudRate: number; reads: number }
  | { kind: 'error'; message: string };

/** Nombre legible del puerto (el navegador solo da los números USB del fabricante y del producto). */
export function serialPortLabel(info: { usbVendorId?: number; usbProductId?: number } | null | undefined): string {
  if (!info?.usbVendorId) return 'Lector por puerto serie';
  const hex = (n: number) => n.toString(16).padStart(4, '0').toUpperCase();
  return `Lector USB serie ${hex(info.usbVendorId)}:${hex(info.usbProductId ?? 0)}`;
}

/** Por qué falló abrir el puerto, en palabras de la tienda. */
export function serialErrorText(err: unknown): string {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotFoundError') return 'No se eligió ningún puerto.';
  if (name === 'SecurityError') return 'El navegador no dio permiso para usar el puerto.';
  if (name === 'InvalidStateError') return 'El puerto ya estaba abierto (¿otra pestaña de Facturo o el programa del lector lo está usando?). Ciérralo y vuelve a intentar.';
  if (name === 'NetworkError') return 'No se pudo abrir el puerto: revisa el cable o que ningún otro programa lo esté usando.';
  return 'No se pudo conectar el lector por puerto serie.';
}
