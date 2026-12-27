/**
 * Lado de la app del buzón de yapeos (bloque 267): crea el buzón, lo recuerda en este equipo y lee los yapeos.
 * La clave vive solo en este equipo (localStorage): quien la tiene puede reenviar y leer avisos.
 */
import { useEffect, useState } from 'react';
import { cleanYapeos, parseInboxLink, YAPE_INBOX_KEY, YAPE_POLL_MS, type YapeInboxLink, type Yapeo } from '../domain/yapeInbox';

export function readInboxLink(): YapeInboxLink | null {
  try {
    return parseInboxLink(localStorage.getItem(YAPE_INBOX_KEY));
  } catch {
    return null;
  }
}

export function saveInboxLink(link: YapeInboxLink | null): void {
  try {
    if (link) localStorage.setItem(YAPE_INBOX_KEY, JSON.stringify(link));
    else localStorage.removeItem(YAPE_INBOX_KEY);
  } catch {
    /* sin almacenamiento: no se recuerda */
  }
}

export async function createInbox(): Promise<YapeInboxLink> {
  const r = await fetch('/api/yapeos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const body = (await r.json().catch(() => ({}))) as { id?: string; token?: string; error?: string };
  if (!r.ok || !body.id || !body.token) throw new Error(body.error ?? 'No se pudo crear el buzón de yapeos (¿sin internet?).');
  const link = { id: body.id, token: body.token };
  saveInboxLink(link);
  return link;
}

export interface InboxRead {
  yapeos: Yapeo[];
  ignored: number;
  lastAt: number | null;
}

export async function fetchYapeos(link: YapeInboxLink, since = 0): Promise<InboxRead> {
  const r = await fetch(`/api/yapeos/${link.id}?desde=${since}`, { headers: { authorization: `Bearer ${link.token}` }, cache: 'no-store' });
  const body = (await r.json().catch(() => ({}))) as { yapeos?: unknown; ignored?: unknown; lastAt?: unknown; error?: string };
  if (!r.ok) throw new Error(body.error ?? 'No se pudo leer el buzón de yapeos.');
  return { yapeos: cleanYapeos(body.yapeos), ignored: typeof body.ignored === 'number' ? body.ignored : 0, lastAt: typeof body.lastAt === 'number' ? body.lastAt : null };
}

/** Lee el buzón cada `pollMs` mientras `active` (null = sin buzón en este equipo). */
export function useYapeos(link: YapeInboxLink | null, since: number, active = true, pollMs = YAPE_POLL_MS): { read: InboxRead | null; error: string | null } {
  const [read, setRead] = useState<InboxRead | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = link?.id;
  const token = link?.token;
  useEffect(() => {
    if (!id || !token || !active) return;
    let alive = true;
    const tick = () =>
      fetchYapeos({ id, token }, since)
        .then((r) => {
          if (!alive) return;
          setRead(r);
          setError(null);
        })
        .catch((e: Error) => alive && setError(e.message));
    void tick();
    const timer = pollMs > 0 ? setInterval(tick, pollMs) : null;
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [id, token, since, active, pollMs]);
  return { read, error };
}
