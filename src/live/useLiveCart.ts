import { useCallback, useEffect, useRef, useState } from 'react';
import { liveLink, type LiveConfirmation, type LiveSnapshot } from '../domain/liveCart';

/**
 * Carrito en vivo desde la Caja (bloque 255): al entrar el primer producto pide un carrito nuevo a `/api/vivo`
 * (Worker de Cloudflare; en la PC, el servidor de Vite), manda cada cambio medio segundo después del último y, al
 * confirmar la venta, la marca confirmada (dura 7 días) con el enlace de la boleta. Si el carrito se vacía sin
 * vender, lo marca cancelado. Sin internet no pasa nada: la caja sigue igual y el QR no aparece.
 */

export interface LiveSessionState {
  /** Enlace que va en el QR (null: todavía no hay, o no hay conexión). */
  link: string | null;
  problem: string | null;
}

interface Session {
  id: string;
  token: string;
  link: string;
}

const DEBOUNCE_MS = 500;

async function call(path: string, init: RequestInit): Promise<Response | null> {
  try {
    return await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } });
  } catch {
    return null;
  }
}

async function put(s: Session, body: unknown): Promise<'ok' | 'perdido' | 'error'> {
  const r = await call(`/api/vivo/${s.id}`, { method: 'PUT', body: JSON.stringify(body), headers: { authorization: `Bearer ${s.token}` } });
  if (!r) return 'error';
  if (r.ok) return 'ok';
  // Vencido, borrado o ya cerrado: la próxima vez se pide un carrito nuevo.
  return r.status === 404 || r.status === 410 || r.status === 409 || r.status === 403 ? 'perdido' : 'error';
}

export function useLiveCart(snapshot: LiveSnapshot | null, enabled: boolean): LiveSessionState & { confirm: (c: LiveConfirmation | Promise<LiveConfirmation>) => void } {
  const [state, setState] = useState<LiveSessionState>({ link: null, problem: null });
  const session = useRef<Session | null>(null);
  const creating = useRef<Promise<Session | null> | null>(null);
  const last = useRef<LiveSnapshot | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // La caja se vuelve a dibujar seguido (reloj, avisos): solo un cambio real del carrito se manda.
  const key = snapshot?.lines.length ? JSON.stringify(snapshot) : '';
  const latest = useRef(snapshot);
  latest.current = snapshot;

  const drop = useCallback(() => {
    session.current = null;
    setState({ link: null, problem: null });
  }, []);

  const ensure = useCallback(async (): Promise<Session | null> => {
    if (session.current) return session.current;
    creating.current ??= (async () => {
      const r = await call('/api/vivo', { method: 'POST', body: '{}' });
      if (!r || !r.ok) {
        setState({ link: null, problem: r ? 'El QR en vivo no está disponible ahora.' : 'Sin internet: el QR en vivo vuelve cuando haya conexión.' });
        return null;
      }
      const j = (await r.json()) as { id: string; token: string };
      const s = { id: j.id, token: j.token, link: liveLink(window.location.origin, j.id) };
      session.current = s;
      setState({ link: s.link, problem: null });
      return s;
    })().finally(() => {
      creating.current = null;
    });
    return creating.current;
  }, []);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    if (timer.current) clearTimeout(timer.current);
    const snap = latest.current;
    if (!key || !snap) {
      // Se vació sin venderse: el carrito se cancela (vence a los 60 minutos de creado).
      const s = session.current;
      last.current = null;
      if (s) {
        drop();
        void put(s, { status: 'cancelada' });
      }
      return;
    }
    last.current = snap;
    timer.current = setTimeout(() => {
      void (async () => {
        const s = await ensure();
        if (!s || !last.current) return;
        const r = await put(s, { snapshot: last.current });
        if (r === 'perdido' && session.current === s) drop();
      })();
    }, DEBOUNCE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [key, enabled, ensure, drop]);

  const confirm = useCallback(
    (c: LiveConfirmation | Promise<LiveConfirmation>) => {
      const s = session.current;
      const snap = last.current;
      if (timer.current) clearTimeout(timer.current);
      // Se suelta antes de que el carrito se vacíe, así no se cancela: la venta queda confirmada 7 días.
      session.current = null;
      last.current = null;
      setState({ link: null, problem: null });
      // `c` puede tardar (el enlace de la boleta se comprime): el carrito ya quedó soltado arriba.
      if (s && snap) void Promise.resolve(c).then((confirmation) => put(s, { snapshot: snap, status: 'confirmada', confirmation }));
    },
    [],
  );

  return { ...state, confirm };
}
