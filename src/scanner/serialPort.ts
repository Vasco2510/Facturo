import {
  createLineSplitter,
  normalizeSerialMemory,
  SERIAL_KEY,
  serialErrorText,
  serialPortLabel,
  type SerialMemory,
  type SerialState,
} from '../domain/serialScanner';

/**
 * Lector por puerto serie con Web Serial (bloque 270; Chrome y Edge en la PC, con https o localhost). Tipos mínimos
 * propios porque lib.dom no los trae. La primera vez la persona elige el puerto (el navegador lo pide con un toque);
 * después el permiso queda y al abrir la app se reconecta solo.
 */
interface FacturoSerialPort {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readonly readable: ReadableStream<Uint8Array> | null;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}

interface FacturoSerial extends EventTarget {
  requestPort(options?: { filters?: unknown[] }): Promise<FacturoSerialPort>;
  getPorts(): Promise<FacturoSerialPort[]>;
}

export function serialApi(): FacturoSerial | null {
  if (typeof navigator === 'undefined') return null;
  return (navigator as unknown as { serial?: FacturoSerial }).serial ?? null;
}

export const serialSecure = () => typeof window !== 'undefined' && window.isSecureContext === true;

export function readSerialMemory(): SerialMemory {
  try {
    const raw = localStorage.getItem(SERIAL_KEY);
    return normalizeSerialMemory(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeSerialMemory(null);
  }
}

function writeSerialMemory(m: SerialMemory): void {
  try {
    localStorage.setItem(SERIAL_KEY, JSON.stringify(m));
  } catch {
    /* sin almacenamiento: se reconecta a mano */
  }
}

/**
 * Una sola conexión por página (fuera de React): sigue abierta al cambiar de pantalla o de usuario. Quien escucha
 * (el proveedor del lector) se anota con `listen`.
 */
export class SerialScanner {
  private port: FacturoSerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private reads = 0;
  private closing = false;
  private state: SerialState = { kind: 'sin-conectar' };
  private codeTo: ((code: string) => void) | null = null;
  private stateTo: ((s: SerialState) => void) | null = null;

  /** Recibe cada lectura y cada cambio de estado (el actual llega enseguida). Devuelve cómo dejar de escuchar. */
  listen(onCode: (code: string) => void, onState: (s: SerialState) => void): () => void {
    this.codeTo = onCode;
    this.stateTo = onState;
    onState(this.state);
    return () => {
      if (this.codeTo === onCode) this.codeTo = null;
      if (this.stateTo === onState) this.stateTo = null;
    };
  }

  current(): SerialState {
    return this.state;
  }

  private onCode(code: string) {
    this.codeTo?.(code);
  }

  private onState(s: SerialState) {
    this.state = s;
    this.stateTo?.(s);
  }

  /** Con un toque de la persona: elegir el puerto y abrirlo. */
  async connect(baudRate: number): Promise<void> {
    const api = serialApi();
    if (!api) return this.onState({ kind: 'error', message: 'Este navegador no puede usar puertos serie.' });
    let port: FacturoSerialPort;
    try {
      port = await api.requestPort();
    } catch (err) {
      return this.onState({ kind: 'error', message: serialErrorText(err) });
    }
    await this.open(port, baudRate);
  }

  /** Al abrir la app: el primer puerto que ya tiene permiso, sin preguntar. */
  async reconnect(baudRate: number): Promise<boolean> {
    const api = serialApi();
    if (!api || this.port) return false;
    try {
      const [port] = await api.getPorts();
      if (!port) return false;
      await this.open(port, baudRate);
      return true;
    } catch {
      return false;
    }
  }

  async disconnect(forget = true): Promise<void> {
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* ya estaba cerrado */
    }
    try {
      await this.port?.close();
    } catch {
      /* ya estaba cerrado */
    }
    this.port = null;
    this.reader = null;
    this.closing = false;
    if (forget) writeSerialMemory({ ...readSerialMemory(), auto: false });
    this.onState({ kind: 'sin-conectar' });
  }

  private async open(port: FacturoSerialPort, baudRate: number): Promise<void> {
    if (this.port) await this.disconnect(false);
    this.onState({ kind: 'conectando' });
    try {
      await port.open({ baudRate });
    } catch (err) {
      return this.onState({ kind: 'error', message: serialErrorText(err) });
    }
    this.port = port;
    this.reads = 0;
    writeSerialMemory({ auto: true, baudRate });
    const label = serialPortLabel(port.getInfo());
    this.onState({ kind: 'conectado', label, baudRate, reads: 0 });
    void this.readLoop(port, label, baudRate);
  }

  private async readLoop(port: FacturoSerialPort, label: string, baudRate: number): Promise<void> {
    const splitter = createLineSplitter();
    const decoder = new TextDecoder();
    try {
      while (port.readable && this.port === port) {
        const reader = port.readable.getReader();
        this.reader = reader;
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            for (const code of splitter.push(decoder.decode(value, { stream: true }))) {
              this.reads++;
              this.onCode(code);
              this.onState({ kind: 'conectado', label, baudRate, reads: this.reads });
            }
          }
        } finally {
          reader.releaseLock();
        }
        if (this.closing) return;
      }
    } catch {
      if (this.closing || this.port !== port) return;
      this.port = null;
      this.reader = null;
      // Se desenchufó o se cortó: queda recordado para reconectar al volver a conectarlo.
      this.onState({ kind: 'error', message: 'Se desconectó el lector. Vuelve a enchufarlo: Facturo lo reconecta solo.' });
    }
  }
}

/** La conexión de esta página. */
export const serialScanner = new SerialScanner();
