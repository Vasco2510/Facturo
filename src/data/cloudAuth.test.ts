import { describe, expect, it } from 'vitest';
import {
  CONFIRM_EMAIL_TEXT,
  EXPIRED_TEXT,
  INACTIVE_TEXT,
  OFFLINE_TEXT,
  cloudErrorText,
  credentialsProblem,
  parseCloudProfile,
  signInToCloud,
  signOutOfCloud,
  signUpToCloud,
  startCloud,
  stateOnAuthEvent,
  type CloudState,
} from './cloudAuth';
import { FakeSupabase } from './testing/fakeSupabase';

const PASS = 'clave123';

describe('correo y contraseña', () => {
  it('revisa antes de mandar', () => {
    expect(credentialsProblem('', PASS)).toBe('Escribe tu correo.');
    expect(credentialsProblem('dueno', PASS)).toBe('Ese correo no parece válido.');
    expect(credentialsProblem('dueno@tienda.pe', '')).toBe('Escribe tu contraseña.');
    expect(credentialsProblem('dueno@tienda.pe', '123')).toBe('La contraseña tiene al menos 6 caracteres.');
    expect(credentialsProblem(' dueno@tienda.pe ', PASS)).toBeNull();
  });

  it('cada falla de Supabase con su texto en español', () => {
    expect(cloudErrorText({ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 })).toBe(OFFLINE_TEXT);
    expect(cloudErrorText({ message: 'TypeError: NetworkError when attempting to fetch resource.' })).toBe(OFFLINE_TEXT);
    expect(cloudErrorText({ message: 'JWT expired', code: 'PGRST301' })).toBe(EXPIRED_TEXT);
    expect(cloudErrorText({ message: 'Invalid Refresh Token: Refresh Token Not Found' })).toBe(EXPIRED_TEXT);
    expect(cloudErrorText({ message: 'Invalid login credentials', status: 400 })).toBe('Correo o contraseña incorrectos.');
    expect(cloudErrorText({ message: 'Email not confirmed' })).toBe('Falta confirmar el correo: revisa tu bandeja de entrada.');
    expect(cloudErrorText({ message: 'User already registered' })).toBe('Ese correo ya tiene cuenta: entra con tu contraseña.');
    expect(cloudErrorText({ message: 'Signups not allowed for this instance' })).toContain('pide al dueño');
    expect(cloudErrorText({ message: 'Request rate limit reached', status: 429 })).toContain('Demasiados intentos');
    expect(cloudErrorText({ message: 'Could not find the function public.claim_business_owner without parameters in the schema cache' })).toContain('0022');
    expect(cloudErrorText({ message: 'algo raro' })).toBe('No se pudo entrar a la nube: algo raro');
  });

  it('lee el perfil (cajero es vendedor) y rechaza lo raro', () => {
    expect(parseCloudProfile({ id: 'x', display_name: 'Ana', role: 'cajero', active: true, became_owner: false })).toEqual({
      id: 'x',
      name: 'Ana',
      role: 'vendedor',
      active: true,
      becameOwner: false,
    });
    expect(parseCloudProfile([{ id: 'x', display_name: '', role: 'owner', active: true, became_owner: true }])?.name).toBe('Sin nombre');
    expect(parseCloudProfile({ id: 'x', role: 'jefe' })).toBeNull();
    expect(parseCloudProfile(null)).toBeNull();
    expect(parseCloudProfile('hola')).toBeNull();
  });
});

describe('entrar a la nube (cliente falso, sin red)', () => {
  it('el primero de un negocio vacío queda como dueño; el siguiente espera que lo activen', async () => {
    const sb = new FakeSupabase();
    sb.addUser('duena@tienda.pe', PASS);
    const first = await signInToCloud(sb, ' duena@tienda.pe ', PASS);
    expect(first).toEqual({ status: 'dentro', email: 'duena@tienda.pe', profile: { id: 'u-1', name: 'duena', role: 'owner', active: true, becameOwner: true } });
    expect(sb.calls).toEqual(['signIn:duena@tienda.pe', 'rpc:claim_business_owner']);

    // Volver a entrar no cambia nada.
    await signOutOfCloud(sb);
    const again = await signInToCloud(sb, 'duena@tienda.pe', PASS);
    expect(again.status === 'dentro' && again.profile).toMatchObject({ role: 'owner', becameOwner: false });

    // Otra cuenta en un negocio con dueña: nace vendedor desactivado y no entra.
    await signOutOfCloud(sb);
    sb.addUser('beto@tienda.pe', PASS);
    expect(await signInToCloud(sb, 'beto@tienda.pe', PASS)).toEqual({ status: 'fuera', message: INACTIVE_TEXT, tone: 'error' });
    expect(sb.session).toBeNull(); // se cerró su sesión
    expect(sb.profiles.find((p) => p.display_name === 'beto')).toMatchObject({ role: 'vendedor', active: false });

    // Cuando la dueña lo activa, entra como vendedor.
    sb.profiles.find((p) => p.display_name === 'beto')!.active = true;
    const beto = await signInToCloud(sb, 'beto@tienda.pe', PASS);
    expect(beto.status === 'dentro' && beto.profile).toMatchObject({ role: 'vendedor', becameOwner: false });
  });

  it('un usuario de Auth sin perfil (creado en el panel) recibe uno', async () => {
    const sb = new FakeSupabase();
    sb.addUser('duena@tienda.pe', PASS, { withProfile: false });
    expect(sb.profiles).toHaveLength(0);
    const r = await signInToCloud(sb, 'duena@tienda.pe', PASS);
    expect(r.status === 'dentro' && r.profile).toMatchObject({ role: 'owner', becameOwner: true });
  });

  it('contraseña errada, correo sin confirmar y datos incompletos', async () => {
    const sb = new FakeSupabase();
    sb.addUser('duena@tienda.pe', PASS);
    sb.addUser('nuevo@tienda.pe', PASS, { confirmed: false });
    expect(await signInToCloud(sb, 'duena@tienda.pe', 'otra123')).toEqual({ status: 'fuera', message: 'Correo o contraseña incorrectos.', tone: 'error' });
    expect(await signInToCloud(sb, 'nuevo@tienda.pe', PASS)).toMatchObject({ status: 'fuera', message: 'Falta confirmar el correo: revisa tu bandeja de entrada.' });
    expect(await signInToCloud(sb, '', PASS)).toEqual({ status: 'fuera', message: 'Escribe tu correo.', tone: 'error' });
    expect(sb.calls.filter((c) => c.startsWith('signIn'))).toHaveLength(2); // el vacío no llegó a la nube
  });

  it('sin internet: mensaje claro, sin intentar si el navegador ya sabe que no hay red', async () => {
    const sb = new FakeSupabase();
    sb.addUser('duena@tienda.pe', PASS);
    expect(await signInToCloud(sb, 'duena@tienda.pe', PASS, false)).toEqual({ status: 'fuera', message: OFFLINE_TEXT, tone: 'error' });
    expect(sb.calls).toEqual([]);
    sb.offline = true;
    expect(await signInToCloud(sb, 'duena@tienda.pe', PASS)).toEqual({ status: 'fuera', message: OFFLINE_TEXT, tone: 'error' });
  });

  it('al abrir la app: sin sesión, con sesión guardada, sin internet o vencida', async () => {
    const sb = new FakeSupabase();
    expect(await startCloud(sb)).toEqual({ status: 'fuera' });
    sb.addUser('duena@tienda.pe', PASS);
    await signInToCloud(sb, 'duena@tienda.pe', PASS);
    expect(await startCloud(sb)).toMatchObject({ status: 'dentro', email: 'duena@tienda.pe' });

    // Sesión guardada pero sin internet: se puede reintentar (nunca pantalla en blanco).
    sb.offline = true;
    expect(await startCloud(sb)).toEqual({ status: 'error', message: OFFLINE_TEXT, email: 'duena@tienda.pe' });
    sb.offline = false;

    // El token venció (la base dice «JWT expired»): se sale y se pide volver a entrar.
    sb.expired = true;
    expect(await startCloud(sb)).toEqual({ status: 'fuera', message: EXPIRED_TEXT, tone: 'aviso' });
    expect(sb.session).toBeNull();
  });

  it('getSession que falla o que lanza', async () => {
    const sb = new FakeSupabase();
    sb.auth.getSession = async () => ({ data: { session: null }, error: { message: 'Invalid Refresh Token: Refresh Token Not Found' } });
    expect(await startCloud(sb)).toEqual({ status: 'fuera', message: EXPIRED_TEXT, tone: 'aviso' });
    sb.auth.getSession = async () => ({ data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 } });
    expect(await startCloud(sb)).toEqual({ status: 'error', message: OFFLINE_TEXT });
    sb.auth.getSession = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await startCloud(sb)).toEqual({ status: 'error', message: OFFLINE_TEXT });
  });

  it('la base sin la migración 0022 o una respuesta rara: error con reintento', async () => {
    const sb = new FakeSupabase();
    sb.addUser('duena@tienda.pe', PASS);
    sb.hasClaimFunction = false;
    const r = await signInToCloud(sb, 'duena@tienda.pe', PASS);
    expect(r.status).toBe('error');
    expect(r.status === 'error' && r.message).toContain('0022');
    sb.hasClaimFunction = true;
    sb.rpc = async () => ({ data: { nada: 1 }, error: null });
    expect(await startCloud(sb)).toEqual({ status: 'error', message: 'La nube respondió algo inesperado al leer tu perfil.', email: 'duena@tienda.pe' });
  });

  it('crear la cuenta del dueño, con y sin confirmar el correo', async () => {
    const sb = new FakeSupabase();
    const r = await signUpToCloud(sb, 'Duena@Tienda.pe', PASS);
    expect(r.status === 'dentro' && r.profile).toMatchObject({ role: 'owner', becameOwner: true });
    expect(await signUpToCloud(sb, 'duena@tienda.pe', PASS)).toMatchObject({ status: 'fuera', message: 'Ese correo ya tiene cuenta: entra con tu contraseña.' });

    const sb2 = new FakeSupabase();
    sb2.requireConfirm = true;
    expect(await signUpToCloud(sb2, 'duena@tienda.pe', PASS)).toEqual({ status: 'fuera', message: CONFIRM_EMAIL_TEXT, tone: 'aviso' });
    expect(await signUpToCloud(sb2, 'x@tienda.pe', PASS, false)).toEqual({ status: 'fuera', message: OFFLINE_TEXT, tone: 'error' });
  });

  it('un SIGNED_OUT que nadie pidió es una sesión vencida', async () => {
    const sb = new FakeSupabase();
    sb.addUser('duena@tienda.pe', PASS);
    let state: CloudState = await signInToCloud(sb, 'duena@tienda.pe', PASS);
    let byUser = false;
    const { data } = sb.auth.onAuthStateChange((event) => {
      state = stateOnAuthEvent(state, event, byUser) ?? state;
    });
    sb.expireSession();
    expect(state).toEqual({ status: 'fuera', message: EXPIRED_TEXT, tone: 'aviso' });

    // Si la persona sale con el botón, sin aviso.
    state = await signInToCloud(sb, 'duena@tienda.pe', PASS);
    expect(state.status).toBe('dentro');
    byUser = true;
    await sb.auth.signOut();
    expect(state).toEqual({ status: 'fuera' });
    data.subscription.unsubscribe();

    // Otros avisos no cambian nada.
    expect(stateOnAuthEvent({ status: 'cargando' }, 'TOKEN_REFRESHED', false)).toBeNull();
    expect(stateOnAuthEvent({ status: 'fuera', message: 'x' }, 'SIGNED_OUT', false)).toBeNull();
  });
});
