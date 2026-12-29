import type { CloudAccount } from '../domain/appMenu';
import { FacturoLogo, MadeWithFacturo } from './FacturoLogo';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  signInToCloud,
  signOutOfCloud,
  signUpToCloud,
  startCloud,
  stateOnAuthEvent,
  verifyCloudPassword,
  type CloudClient,
  type CloudProfile,
  type CloudState,
} from '../data/cloudAuth';
import { ShowSecret } from './PinField';

/**
 * Puerta de la nube (bloque 173, solo con VITE_BACKEND=supabase): correo y contraseña de Supabase Auth ANTES del
 * usuario y PIN de siempre (`children`). Cada falla termina en una pantalla con su mensaje: nunca en blanco.
 *
 * - `client` null + `configError`: la configuración está mal (falta la URL o la clave); solo se muestra el aviso.
 * - `initial`: estado de arranque (para la prueba de humo); en la app empieza en «cargando» y lee la sesión guardada.
 * - `children` puede ser una función del perfil de la nube (bloque 176): la app de adentro sabe quién tiene la sesión
 *   (la pantalla de PIN solo ofrece a esa persona) y se monta recién después de entrar (los datos viven en la nube).
 */
export function CloudGate({
  client,
  configError,
  initial,
  children,
}: {
  client: CloudClient | null;
  configError?: string;
  initial?: CloudState;
  children: ReactNode | ((profile: CloudProfile, account: CloudAccount) => ReactNode);
}) {
  const [state, setState] = useState<CloudState>(initial ?? { status: 'cargando' });
  const byUser = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!client) return;
    let alive = true;
    const { data } = client.auth.onAuthStateChange((event) => {
      const next = stateOnAuthEvent(stateRef.current, event, byUser.current);
      byUser.current = false;
      if (next && alive) setState(next);
    });
    if (!initial) void startCloud(client).then((s) => alive && setState(s));
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [client, initial]);

  if (!client) {
    return (
      <Screen>
        <section className="card narrow" role="alert">
          <h2>No se puede usar la nube</h2>
          <p className="error">{configError ?? 'Falta configurar Supabase.'}</p>
          <p className="muted">Quien instaló la app debe corregir el archivo .env.local y volver a abrirla.</p>
        </section>
      </Screen>
    );
  }

  const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const signOut = async () => {
    byUser.current = true;
    setState(await signOutOfCloud(client));
  };

  if (state.status === 'cargando') {
    return (
      <Screen>
        <section className="card narrow">
          <p className="muted">Conectando con la nube…</p>
        </section>
      </Screen>
    );
  }

  if (state.status === 'error') {
    return (
      <Screen>
        <section className="card narrow" role="alert">
          <h2>No se pudo entrar a la nube</h2>
          <p className="error">{state.message}</p>
          {state.email && <p className="muted">Cuenta: {state.email}</p>}
          <div className="row end">
            <button type="button" onClick={() => void signOut()}>Salir de la nube</button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setState({ status: 'cargando' });
                void startCloud(client).then(setState);
              }}
            >
              Reintentar
            </button>
          </div>
        </section>
      </Screen>
    );
  }

  if (state.status === 'fuera') {
    return (
      <Screen>
        <CloudLoginForm
          state={state}
          onSignIn={(e, p) => signInToCloud(client, e, p, online()).then(setState)}
          onSignUp={(e, p) => signUpToCloud(client, e, p, online()).then(setState)}
        />
      </Screen>
    );
  }

  // Bloque 233: sin barra arriba. El correo y «Salir de la nube» viven en el menú de la app (Mi cuenta).
  const { profile } = state;
  const account: CloudAccount = {
    email: state.email,
    becameOwner: profile.becameOwner,
    onSignOut: () => void signOut(),
    verifyPassword: (password) => verifyCloudPassword(client, state.email, password, online()),
  };
  return <>{typeof children === 'function' ? children(profile, account) : children}</>;
}

/** Las pantallas de la puerta, con el mismo marco que la app. */
function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="app gate">
      <header className="gate-brand">
        <FacturoLogo tagline />
      </header>
      <main>
        {children}
        <MadeWithFacturo />
      </main>
    </div>
  );
}

/** Correo y contraseña; «Crear la cuenta» es para el dueño la primera vez (el equipo lo crea él desde la app). */
export function CloudLoginForm({
  state,
  onSignIn,
  onSignUp,
}: {
  state: Extract<CloudState, { status: 'fuera' }>;
  onSignIn: (email: string, password: string) => Promise<unknown>;
  onSignUp: (email: string, password: string) => Promise<unknown>;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card narrow login"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        try {
          await (creating ? onSignUp : onSignIn)(email, password);
        } finally {
          setBusy(false);
          setPassword('');
        }
      }}
    >
      <h2>{creating ? 'Crear mi cuenta' : 'Entrar a la nube'}</h2>
      <p className="muted">
        {creating
          ? 'Quien crea la cuenta en un negocio vacío queda como dueño. Si el dueño te invitó, créala con ese correo. Con el acceso abierto del negocio prendido entras al instante como vendedor; si no, cuando el equipo te active.'
          : 'Con el correo y la contraseña de tu cuenta. Después escribes tu PIN como siempre.'}
      </p>
      <label>
        Correo
        <input type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        Contraseña
        <input type={showPassword ? 'text' : 'password'} autoComplete={creating ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <ShowSecret checked={showPassword} onChange={setShowPassword} label="Ver contraseña" />
      {state.message && (
        <p className={state.tone === 'aviso' ? 'ok' : 'error'} role="alert">
          {state.message}
        </p>
      )}
      <div className="row end">
        <button type="button" className="link" onClick={() => setCreating((c) => !c)}>
          {creating ? 'Ya tengo cuenta' : 'Crear mi cuenta'}
        </button>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Conectando…' : creating ? 'Crear y entrar' : 'Entrar'}
        </button>
      </div>
    </form>
  );
}
