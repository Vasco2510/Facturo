import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { installWedgeListener } from './wedgeListener';

/**
 * A quién le llega el código del lector (bloque 268). Cada pantalla que escanea se anota con `useScanTarget`; la
 * última anotada (la de más arriba: un diálogo abierto sobre la Caja) lo recibe. Si no hay nadie, va a `fallback`
 * (la consulta de precio). Sin proveedor (pruebas de humo) no pasa nada.
 */
type Handler = (code: string) => void;

interface ScanRegistry {
  push(h: { current: Handler }): () => void;
}

const ScanContext = createContext<ScanRegistry | null>(null);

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
  return <ScanContext.Provider value={registry}>{children}</ScanContext.Provider>;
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
