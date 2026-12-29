import { useCallback, useEffect, useRef, useState } from 'react';
import { VISIT_LOG_KEY, liveLink, mergeVisitLog, parseVisitLog, type LiveConfirmation, type LiveSnapshot, type LiveVisit } from '../domain/liveCart';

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

/** Bloque 260: cada cuánto mira la caja quién abrió el enlace (solo con el QR a la vista). */
const VISITS_POLL_MS = 15_000;

/** Guarda las visitas en el registro de este equipo (para Finanzas › Análisis). */
function logVisits(cartId: string, visits: LiveVisit[]): void {
  if (!visits.length || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(VISIT_LOG_KEY, JSON.stringify(mergeVisitLog(parseVisitLog(localStorage.getItem(VISIT_LOG_KEY)), cartId, visits)));
  } catch {
    /* almacenamiento lleno: no se registra */
  }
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

/**
 * `saleKey` (bloque 259): con varios clientes a la vez cada venta tiene su propio QR. Al pasar a otro cliente la sesión
 * de la venta anterior se guarda (su QR sigue mostrando su lista) y se retoma al volver a ella.
 */
export function useLiveCart(snapshot: LiveSnapshot | null, enabled: boolean, saleKey = ''): LiveSessionState & { visits: LiveVisit[]; confirm: (c: LiveConfirmation | Promise<LiveConfirmation>) => void } {
  const [state, setState] = useState<LiveSessionState>({ link: null, problem: null });
  const [seen, setSeen] = useState<{ link: string; visits: LiveVisit[] } | null>(null);
  const session = useRef<Session | null>(null);
  const creating = useRef<Promise<Session | null> | null>(null);
  const last = useRef<LiveSnapshot | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // La caja se vuelve a dibujar seguido (reloj, avisos): solo un cambio real del carrito se manda.
  const key = snapshot?.lines.length ? JSON.stringify(snapshot) : '';
  const latest = useRef(snapshot);
  latest.current = snapshot;
  const parked = useRef(new Map<string, Session>());
  const currentKey = useRef(saleKey);

  const drop = useCallback(() => {
    session.current = null;
    setState({ link: null, problem: null });
  }, []);

  const ensure = useCallback(async (): Promise<Session | null> => {
    if (session.current) return session.current;
    const forKey = currentKey.current;
    creating.current ??= (async () => {
      const r = await call('/api/vivo', { method: 'POST', body: '{}' });
      if (!r || !r.ok) {
        setState({ link: null, problem: r ? 'El QR en vivo no está disponible ahora.' : 'Sin internet: el QR en vivo vuelve cuando haya conexión.' });
        return null;
      }
      const j = (await r.json()) as { id: string; token: string };
      const s = { id: j.id, token: j.token, link: liveLink(window.location.origin, j.id) };
      // Se cambió de cliente mientras se creaba: el QR es del cliente anterior.
      if (currentKey.current !== forKey) {
        parked.current.set(forKey, s);
        return null;
      }
      session.current = s;
      setState({ link: s.link, problem: null });
      return s;
    })().finally(() => {
      creating.current = null;
    });
    return creating.current;
  }, []);

  // Va antes del efecto que manda el carrito: al cambiar de cliente, primero se cambia de sesión.
  useEffect(() => {
    if (currentKey.current === saleKey) return;
    if (timer.current) clearTimeout(timer.current);
    if (session.current) parked.current.set(currentKey.current, session.current);
    currentKey.current = saleKey;
    session.current = parked.current.get(saleKey) ?? null;
    parked.current.delete(saleKey);
    creating.current = null;
    last.current = null;
    setState({ link: session.current?.link ?? null, problem: null });
  }, [saleKey]);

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

  // Bloque 260: quién abrió el enlace del carrito que se muestra.
  useEffect(() => {
    const link = state.link;
    if (!link || typeof window === 'undefined') return;
    let alive = true;
    const look = async () => {
      const s = session.current;
      if (!s || s.link !== link || document.visibilityState !== 'visible') return;
      const r = await call(`/api/vivo/${s.id}/visitas`, { method: 'GET', headers: { authorization: `Bearer ${s.token}` } });
      if (!alive || !r?.ok) return;
      const visits = ((await r.json()) as { visits?: LiveVisit[] }).visits ?? [];
      if (!alive) return;
      setSeen({ link, visits });
      logVisits(s.id, visits);
    };
    const timer = setInterval(() => void look(), VISITS_POLL_MS);
    const first = setTimeout(() => void look(), 4_000);
    return () => {
      alive = false;
      clearInterval(timer);
      clearTimeout(first);
    };
  }, [state.link]);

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

  return { ...state, visits: seen && seen.link === state.link ? seen.visits : [], confirm };
}
