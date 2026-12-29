import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SerialState } from '../domain/serialScanner';
import { readSerialMemory, serialApi, serialScanner } from './serialPort';
import { installWedgeListener } from './wedgeListener';

/**
 * A quién le llega el código del lector (bloques 268 y 270). Cada pantalla que escanea se anota con `useScanTarget`;
 * la última anotada (la de más arriba: un diálogo abierto sobre la Caja) lo recibe. Si no hay nadie, va a `fallback`
 * (la consulta de precio). Llegan igual los del lector de teclado y los del lector por puerto serie. Sin proveedor
 * (pruebas de humo) no pasa nada.
 */
type Handler = (code: string) => void;

interface ScanRegistry {
  push(h: { current: Handler }): () => void;
}

export interface SerialControl {
  state: SerialState;
  connect(baudRate: number): Promise<void>;
  disconnect(): Promise<void>;
}

const ScanContext = createContext<ScanRegistry | null>(null);
const SerialContext = createContext<SerialControl | null>(null);

export function ScannerProvider({ children, fallback }: { children: ReactNode; fallback?: Handler }) {
  const stack = useRef<{ current: Handler }[]>([]);
  const fallbackRef = useRef(fallback);
  useEffect(() => {
    fallbackRef.current = fallback;
  }, [fallback]);
  const [registry] = useState<ScanRegistry>(() => ({
    push(h) {
      stack.current.push(h);
      return () => {
        stack.current = stack.current.filter((x) => x !== h);
      };
    },
  }));
  const [serialState, setSerialState] = useState<SerialState>(() => serialScanner.current());

  useEffect(
    () =>
      installWedgeListener({
        onCode: (code) => {
          const top = stack.current.at(-1);
          if (top) top.current(code);
          else fallbackRef.current?.(code);
        },
      }),
    [],
  );

  // El lector serie de la página entrega aquí lo que lee mientras haya sesión.
  useEffect(
    () =>
      serialScanner.listen((code) => {
        const top = stack.current.at(-1);
        if (top) top.current(code);
        else fallbackRef.current?.(code);
      }, setSerialState),
    [],
  );

  // Lector serie ya usado en este equipo: se reconecta al abrir la app y al volver a enchufarlo.
  useEffect(() => {
    const api = serialApi();
    if (!api) return;
    const again = () => {
      const m = readSerialMemory();
      if (m.auto) void serialScanner.reconnect(m.baudRate);
    };
    again();
    api.addEventListener('connect', again);
    return () => api.removeEventListener('connect', again);
  }, []);

  const [control] = useState(() => ({
    connect: (baud: number) => serialScanner.connect(baud),
    disconnect: () => serialScanner.disconnect(true),
  }));
  return (
    <ScanContext.Provider value={registry}>
      <SerialContext.Provider value={{ state: serialState, ...control }}>{children}</SerialContext.Provider>
    </ScanContext.Provider>
  );
}

/** La pantalla recibe el código del lector mientras está abierta (y `active`). */
export function useScanTarget(handler: Handler, active = true): void {
  const registry = useContext(ScanContext);
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (!registry || !active) return;
    return registry.push(ref);
  }, [registry, active]);
}

/** Estado y control del lector por puerto serie (null fuera del proveedor). */
export function useSerialScanner(): SerialControl | null {
  return useContext(SerialContext);
}
