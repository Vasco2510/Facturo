/**
 * Supabase falso en memoria para las pruebas (sin red ni paquetes). Imita lo que usa `cloudAuth.ts`: Auth con correo
 * y contraseña (con o sin confirmar el correo), la sesión guardada, los avisos de `onAuthStateChange` y la función
 * `claim_business_owner()` de la migración 0022 (el primero de un negocio vacío queda como dueño; con dueño, los
 * nuevos nacen vendedores desactivados). Permite simular falta de internet y una sesión vencida.
 */
import type { CloudAuthEvent, CloudClient, CloudError, CloudSession } from '../cloudAuth';

interface FakeAuthUser {
  id: string;
  email: string;
  password: string;
  confirmed: boolean;
}

export interface FakeProfile {
  id: string;
  display_name: string;
  role: 'owner' | 'admin' | 'vendedor' | 'cajero';
  active: boolean;
}

const NETWORK: CloudError = { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 };

export class FakeSupabase implements CloudClient {
  users: FakeAuthUser[] = [];
  profiles: FakeProfile[] = [];
  session: CloudSession | null = null;
  /** Sin internet: cada llamada responde como supabase-js cuando falla el fetch. */
  offline = false;
  /** El proyecto pide confirmar el correo al crear la cuenta (signUp sin sesión). */
  requireConfirm = false;
  /** El token venció y no se pudo renovar: la base responde «JWT expired». */
  expired = false;
  /** Cada llamada, para revisar en las pruebas. */
  calls: string[] = [];
  /** Si ya existe la migración 0022 en la base. */
  hasClaimFunction = true;
  private listeners: ((event: CloudAuthEvent, session: CloudSession | null) => void)[] = [];
  private seq = 0;

  /** Crea una cuenta como lo haría el panel de Supabase (sin perfil si `withProfile` es false). */
  addUser(email: string, password: string, opts: { withProfile?: boolean; confirmed?: boolean } = {}): string {
    const id = `u-${++this.seq}`;
    this.users.push({ id, email, password, confirmed: opts.confirmed ?? true });
    if (opts.withProfile ?? true) this.newProfile(id, email);
    return id;
  }

  /** El trigger handle_new_user: sin dueño nace cajero activo; con dueño, vendedor desactivado. */
  private newProfile(id: string, email: string): FakeProfile {
    const hasOwner = this.profiles.some((p) => p.role === 'owner' && p.active);
    const p: FakeProfile = { id, display_name: email.split('@')[0] || 'Vendedor', role: hasOwner ? 'vendedor' : 'cajero', active: !hasOwner };
    this.profiles.push(p);
    return p;
  }

  private emit(event: CloudAuthEvent, session: CloudSession | null) {
    for (const l of [...this.listeners]) l(event, session);
  }

  private makeSession(u: FakeAuthUser): CloudSession {
    return { access_token: `token-${u.id}-${++this.seq}`, user: { id: u.id, email: u.email } };
  }

  /** La sesión venció y supabase-js no pudo renovarla: la borra y avisa SIGNED_OUT. */
  expireSession(): void {
    this.expired = true;
    this.session = null;
    this.emit('SIGNED_OUT', null);
  }

  auth: CloudClient['auth'] = {
    getSession: async () => {
      this.calls.push('getSession');
      // Leer la sesión guardada no usa la red (como supabase-js, salvo que tenga que renovarla).
      return { data: { session: this.session }, error: null };
    },
    signInWithPassword: async ({ email, password }) => {
      this.calls.push(`signIn:${email}`);
      if (this.offline) return { data: { session: null }, error: NETWORK };
      const u = this.users.find((x) => x.email === email.toLowerCase());
      if (!u || u.password !== password) return { data: { session: null }, error: { message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' } };
      if (!u.confirmed) return { data: { session: null }, error: { message: 'Email not confirmed', status: 400, code: 'email_not_confirmed' } };
      this.expired = false;
      this.session = this.makeSession(u);
      this.emit('SIGNED_IN', this.session);
      return { data: { session: this.session }, error: null };
    },
    signUp: async ({ email, password }) => {
      this.calls.push(`signUp:${email}`);
      if (this.offline) return { data: { session: null }, error: NETWORK };
      if (this.users.some((x) => x.email === email.toLowerCase())) return { data: { session: null }, error: { message: 'User already registered', status: 422, code: 'user_already_exists' } };
      if (password.length < 6) return { data: { session: null }, error: { message: 'Password should be at least 6 characters.', status: 422, code: 'weak_password' } };
      const id = this.addUser(email.toLowerCase(), password, { confirmed: !this.requireConfirm });
      if (this.requireConfirm) return { data: { session: null }, error: null };
      this.session = this.makeSession(this.users.find((x) => x.id === id)!);
      this.emit('SIGNED_IN', this.session);
      return { data: { session: this.session }, error: null };
    },
    signOut: async () => {
      this.calls.push('signOut');
      this.session = null;
      this.emit('SIGNED_OUT', null);
      return { error: null };
    },
    onAuthStateChange: (cb) => {
      this.listeners.push(cb);
      return { data: { subscription: { unsubscribe: () => void (this.listeners = this.listeners.filter((l) => l !== cb)) } } };
    },
  };

  async rpc(fn: string): Promise<{ data: unknown; error: CloudError | null }> {
    this.calls.push(`rpc:${fn}`);
    if (this.offline) return { data: null, error: { message: 'TypeError: Failed to fetch', status: 0 } };
    if (this.expired) return { data: null, error: { message: 'JWT expired', code: 'PGRST301' } };
    if (fn !== 'claim_business_owner' || !this.hasClaimFunction) {
      return { data: null, error: { message: `Could not find the function public.${fn} without parameters in the schema cache`, code: 'PGRST202' } };
    }
    const uid = this.session?.user.id;
    if (!uid) return { data: null, error: { message: 'Sin sesión: entra con tu correo y contraseña', code: 'P0001' } };
    let me = this.profiles.find((p) => p.id === uid);
    if (!me) me = this.newProfile(uid, this.session!.user.email ?? '');
    const hasOwner = this.profiles.some((p) => p.role === 'owner' && p.active);
    const others = this.profiles.filter((p) => p.id !== uid).length;
    let became = false;
    if (!hasOwner && others === 0 && me.role !== 'admin' && me.role !== 'owner') {
      me.role = 'owner';
      me.active = true;
      became = true;
    }
    const role = me.role === 'cajero' ? 'vendedor' : me.role;
    return { data: { id: me.id, display_name: me.display_name, role, active: me.active, became_owner: became }, error: null };
  }
}
