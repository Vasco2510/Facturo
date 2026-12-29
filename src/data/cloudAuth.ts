/**
 * Entrar a la nube con correo y contraseña (Supabase Auth, bloque 173). Va ANTES del PIN: primero la cuenta de la
 * nube del equipo, después el usuario y PIN de siempre.
 *
 * Todo pasa por `CloudClient`, la parte de supabase-js que se usa (auth + rpc), para probarlo con un cliente falso
 * sin red (`testing/fakeSupabase.ts`). Tras entrar se llama a `claim_business_owner()` (migración 0022): crea el perfil
 * si falta y, si el negocio está vacío, deja a quien entra como dueño (OWNER).
 *
 * Nunca deja la app en blanco: cada falla (sin internet, sesión vencida, usuario desactivado…) termina en un estado
 * con un mensaje claro.
 */
import type { Role } from '../domain/permissions';

// ---- La parte de supabase-js que se usa ----

export interface CloudError {
  message: string;
  name?: string;
  status?: number;
  code?: string;
}

export interface CloudUser {
  id: string;
  email?: string;
}

export interface CloudSession {
  access_token: string;
  user: CloudUser;
}

export type CloudAuthEvent = 'INITIAL_SESSION' | 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'USER_UPDATED' | 'PASSWORD_RECOVERY' | 'MFA_CHALLENGE_VERIFIED';

export interface CloudClient {
  auth: {
    getSession(): Promise<{ data: { session: CloudSession | null }; error: CloudError | null }>;
    signInWithPassword(c: { email: string; password: string }): Promise<{ data: { session: CloudSession | null }; error: CloudError | null }>;
    signUp(c: { email: string; password: string }): Promise<{ data: { session: CloudSession | null }; error: CloudError | null }>;
    signOut(): Promise<{ error: CloudError | null }>;
    onAuthStateChange(cb: (event: CloudAuthEvent, session: CloudSession | null) => void): { data: { subscription: { unsubscribe(): void } } };
  };
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: CloudError | null }>;
}

// ---- Textos ----

export const OFFLINE_TEXT = 'Sin internet: no se pudo conectar con la nube. Revisa la conexión y vuelve a intentar.';
export const EXPIRED_TEXT = 'Tu sesión en la nube venció. Vuelve a entrar con tu correo y contraseña.';
export const INACTIVE_TEXT = 'Tu usuario de la nube está desactivado. Pide al dueño que lo active en Equipo.';
export const CONFIRM_EMAIL_TEXT = 'Cuenta creada. Revisa tu correo para confirmarla y después entra con tu contraseña.';
export const MIN_PASSWORD = 6;

/** ¿La falla es de red (sin internet, servidor que no responde)? */
export function isNetworkError(e: CloudError | null | undefined): boolean {
  if (!e) return false;
  if (e.name === 'AuthRetryableFetchError' || e.status === 0) return true;
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout/i.test(e.message ?? '');
}

/** ¿La sesión venció o ya no vale? */
export function isExpiredError(e: CloudError | null | undefined): boolean {
  if (!e) return false;
  if (e.code === 'PGRST301' || e.code === 'PGRST303' || e.code === 'refresh_token_not_found' || e.code === 'session_not_found') return true;
  return /jwt expired|invalid refresh token|refresh token not found|session (not found|expired)|auth session missing/i.test(e.message ?? '');
}

/** Texto en español para una falla de Auth o de la base. */
export function cloudErrorText(e: CloudError): string {
  if (isNetworkError(e)) return OFFLINE_TEXT;
  if (isExpiredError(e)) return EXPIRED_TEXT;
  const m = e.message ?? '';
  if (e.code === 'invalid_credentials' || /invalid login credentials/i.test(m)) return 'Correo o contraseña incorrectos.';
  if (e.code === 'email_not_confirmed' || /email not confirmed/i.test(m)) return 'Falta confirmar el correo: revisa tu bandeja de entrada.';
  if (e.code === 'user_already_exists' || /already registered/i.test(m)) return 'Ese correo ya tiene cuenta: entra con tu contraseña.';
  if (e.code === 'weak_password' || /password should be/i.test(m)) return `La contraseña es muy débil: usa al menos ${MIN_PASSWORD} caracteres, mejor con letras y números.`;
  if (e.code === 'signup_disabled' || /signups not allowed/i.test(m)) return 'En este negocio no se pueden crear cuentas desde aquí: pide al dueño que te cree el usuario.';
  if (e.status === 429 || /rate limit|too many/i.test(m)) return 'Demasiados intentos. Espera un momento y vuelve a intentar.';
  if (/claim_business_owner/i.test(m) && /not find|does not exist|no existe/i.test(m)) {
    return 'La base de la nube todavía no tiene las migraciones (falta la 0022). Avisa al dueño.';
  }
  return `No se pudo entrar a la nube: ${m || 'error desconocido'}`;
}

/** Revisa correo y contraseña antes de mandarlos. */
export function credentialsProblem(email: string, password: string): string | null {
  const e = email.trim();
  if (!e) return 'Escribe tu correo.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return 'Ese correo no parece válido.';
  if (!password) return 'Escribe tu contraseña.';
  if (password.length < MIN_PASSWORD) return `La contraseña tiene al menos ${MIN_PASSWORD} caracteres.`;
  return null;
}

// ---- Perfil ----

export interface CloudProfile {
  id: string;
  name: string;
  role: Role;
  active: boolean;
  /** Recién quedó como dueño (primer usuario de un negocio vacío). */
  becameOwner: boolean;
}

/** Lee la respuesta de `claim_business_owner()` (jsonb). El rol viejo `cajero` es vendedor. */
export function parseCloudProfile(data: unknown): CloudProfile | null {
  const d = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  if (!d || typeof d !== 'object' || typeof d.id !== 'string') return null;
  const raw = typeof d.role === 'string' ? d.role : '';
  const role: Role | null = raw === 'owner' || raw === 'admin' ? raw : raw === 'vendedor' || raw === 'cajero' ? 'vendedor' : null;
  if (!role) return null;
  return {
    id: d.id,
    name: typeof d.display_name === 'string' && d.display_name.trim() ? d.display_name : 'Sin nombre',
    role,
    active: d.active === true,
    becameOwner: d.became_owner === true,
  };
}

export function roleWord(role: Role): string {
  return role === 'owner' ? 'Dueño' : role === 'admin' ? 'Administrador' : 'Vendedor';
}

// ---- Estados de la puerta de la nube ----

export type CloudState =
  | { status: 'cargando' }
  /** Sin sesión: pantalla de correo y contraseña, con un aviso opcional (sesión vencida, cuenta creada…). */
  | { status: 'fuera'; message?: string; tone?: 'aviso' | 'error' }
  /** No se pudo terminar de entrar (sin internet…): se puede reintentar o salir. */
  | { status: 'error'; message: string; email?: string }
  | { status: 'dentro'; email: string; profile: CloudProfile };

function emailOf(session: CloudSession): string {
  return session.user.email ?? '';
}

async function safeSignOut(client: CloudClient): Promise<void> {
  try {
    await client.auth.signOut();
  } catch {
    /* sin red: la sesión local igual se borra en supabase-js */
  }
}

/** Con una sesión: pide el perfil (y el dueño si el negocio está vacío). */
export async function loadProfile(client: CloudClient, session: CloudSession): Promise<CloudState> {
  let res: { data: unknown; error: CloudError | null };
  try {
    res = await client.rpc('claim_business_owner');
  } catch (e) {
    return { status: 'error', message: cloudErrorText({ message: String(e) }), email: emailOf(session) };
  }
  if (res.error) {
    if (isExpiredError(res.error)) {
      await safeSignOut(client);
      return { status: 'fuera', message: EXPIRED_TEXT, tone: 'aviso' };
    }
    return { status: 'error', message: cloudErrorText(res.error), email: emailOf(session) };
  }
  const profile = parseCloudProfile(res.data);
  if (!profile) return { status: 'error', message: 'La nube respondió algo inesperado al leer tu perfil.', email: emailOf(session) };
  if (!profile.active) {
    await safeSignOut(client);
    return { status: 'fuera', message: INACTIVE_TEXT, tone: 'error' };
  }
  return { status: 'dentro', email: emailOf(session), profile };
}

/** Al abrir la app: si ya había sesión guardada, la retoma. */
export async function startCloud(client: CloudClient): Promise<CloudState> {
  let res: Awaited<ReturnType<CloudClient['auth']['getSession']>>;
  try {
    res = await client.auth.getSession();
  } catch (e) {
    return { status: 'error', message: cloudErrorText({ message: String(e) }) };
  }
  if (res.error) {
    if (isNetworkError(res.error)) return { status: 'error', message: OFFLINE_TEXT };
    await safeSignOut(client);
    return { status: 'fuera', message: isExpiredError(res.error) ? EXPIRED_TEXT : cloudErrorText(res.error), tone: 'aviso' };
  }
  if (!res.data.session) return { status: 'fuera' };
  return loadProfile(client, res.data.session);
}

/** `online`: navigator.onLine (sin internet se avisa sin intentar). */
export async function signInToCloud(client: CloudClient, email: string, password: string, online = true): Promise<CloudState> {
  const problem = credentialsProblem(email, password);
  if (problem) return { status: 'fuera', message: problem, tone: 'error' };
  if (!online) return { status: 'fuera', message: OFFLINE_TEXT, tone: 'error' };
  let res: Awaited<ReturnType<CloudClient['auth']['signInWithPassword']>>;
  try {
    res = await client.auth.signInWithPassword({ email: email.trim(), password });
  } catch (e) {
    return { status: 'fuera', message: cloudErrorText({ message: String(e) }), tone: 'error' };
  }
  if (res.error || !res.data.session) return { status: 'fuera', message: res.error ? cloudErrorText(res.error) : 'No se pudo entrar a la nube.', tone: 'error' };
  return loadProfile(client, res.data.session);
}

/**
 * Crear una cuenta (pensado para el dueño, la primera vez). Si el proyecto pide confirmar el correo, no hay sesión
 * todavía: se avisa. Los demás usuarios del Equipo los crea el dueño desde la app (bloque 176); si alguien se registra
 * solo en un negocio con dueño, su perfil nace desactivado.
 */
export async function signUpToCloud(client: CloudClient, email: string, password: string, online = true): Promise<CloudState> {
  const problem = credentialsProblem(email, password);
  if (problem) return { status: 'fuera', message: problem, tone: 'error' };
  if (!online) return { status: 'fuera', message: OFFLINE_TEXT, tone: 'error' };
  let res: Awaited<ReturnType<CloudClient['auth']['signUp']>>;
  try {
    res = await client.auth.signUp({ email: email.trim(), password });
  } catch (e) {
    return { status: 'fuera', message: cloudErrorText({ message: String(e) }), tone: 'error' };
  }
  if (res.error) return { status: 'fuera', message: cloudErrorText(res.error), tone: 'error' };
  if (!res.data.session) return { status: 'fuera', message: CONFIRM_EMAIL_TEXT, tone: 'aviso' };
  return loadProfile(client, res.data.session);
}

/**
 * «¿Olvidaste tu PIN?» en la nube (bloque 246): la contraseña de la cuenta prueba que es la misma persona. Devuelve el
 * problema en español o null si es correcta. La sesión sigue siendo la de esa cuenta.
 */
export async function verifyCloudPassword(client: CloudClient, email: string, password: string, online = true): Promise<string | null> {
  if (!password) return 'Escribe la contraseña de tu cuenta.';
  if (!online) return OFFLINE_TEXT;
  try {
    const res = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (res.error || !res.data.session) return res.error ? cloudErrorText(res.error) : 'No se pudo revisar la contraseña.';
    return null;
  } catch (e) {
    return cloudErrorText({ message: String(e) });
  }
}

export async function signOutOfCloud(client: CloudClient): Promise<CloudState> {
  await safeSignOut(client);
  return { status: 'fuera' };
}

/**
 * Qué hacer ante un aviso de supabase-js. `byUser`: la salida la pidió la persona (botón «Salir de la nube»).
 * Un SIGNED_OUT que nadie pidió es una sesión vencida (no se pudo renovar). Devuelve null si no cambia nada.
 */
export function stateOnAuthEvent(state: CloudState, event: CloudAuthEvent, byUser: boolean): CloudState | null {
  if (event !== 'SIGNED_OUT') return null;
  if (byUser || state.status === 'fuera') return state.status === 'fuera' ? null : { status: 'fuera' };
  return { status: 'fuera', message: EXPIRED_TEXT, tone: 'aviso' };
}
