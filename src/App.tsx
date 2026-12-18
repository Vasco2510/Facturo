import { useEffect, useState } from 'react';
import { ChangePinForm, LoginView } from './components/LoginView';
import { ModuleView } from './components/ModuleView';
import { UpdateBanner } from './components/UpdateBanner';
import { StorageAlert } from './components/StorageAlert';
import { repo } from './data';
import { clearSession, readSession, sessionUser, writeSession } from './domain/login';
import type { KeyValueStore } from './domain/cartStorage';
import type { User } from './domain/users';
import { useSettings } from './settings/SettingsContext';
import { SessionProvider } from './session/SessionContext';
import { resolveNav, visibleModules, type AppModule, type ModuleSection } from './domain/access';
import { headerNameOf } from './domain/texts';

/** La sesión vive en sessionStorage: se pierde al cerrar la pestaña. Sin él (pruebas), una memoria de paso. */
function sessionStore(): KeyValueStore {
  const g = globalThis as { sessionStorage?: KeyValueStore };
  if (g.sessionStorage) return g.sessionStorage;
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

/**
 * `initialUsers` llega ya leído (main.tsx) para que la pantalla de ingreso aparezca sin esperar. `onlyUserId` (nube,
 * bloque 176): la persona de la cuenta de Supabase; es la única que puede entrar con su PIN en este equipo (para
 * cambiar de persona se sale de la nube).
 */
export function App({ initialUsers, onlyUserId }: { initialUsers: User[]; onlyUserId?: string }) {
  const [store] = useState(sessionStore);
  const [users, setUsers] = useState(initialUsers);
  const allowed = (list: User[]) => (onlyUserId ? list.filter((u) => u.id === onlyUserId) : list);
  const [current, setCurrent] = useState<User | null>(() => sessionUser(readSession(store), allowed(initialUsers)));
  // Módulo elegido y la última pantalla vista en cada módulo; «Mi PIN» se abre aparte.
  const [mod, setMod] = useState<AppModule>('caja');
  const [lastSection, setLastSection] = useState<Partial<Record<AppModule, ModuleSection>>>({});
  const [pinOpen, setPinOpen] = useState(false);
  const { settings } = useSettings();

  // Al cambiar de usuario se vuelve a leer la lista (nombres, PIN o permisos pudieron cambiar).
  useEffect(() => {
    let alive = true;
    void repo.listUsers().then((list) => {
      if (!alive) return;
      setUsers(list);
      setCurrent((c) => (c ? sessionUser({ userId: c.id, at: '' }, list) : c));
    });
    return () => {
      alive = false;
    };
  }, [current?.id]);

  // Tras un cambio en Equipo: nombres y permisos nuevos (también los propios) sin volver a entrar.
  const refreshUsers = () => {
    void repo.listUsers().then((list) => {
      setUsers(list);
      setCurrent((c) => (c ? sessionUser({ userId: c.id, at: '' }, list) : c));
    });
  };
  const login = (u: User) => {
    writeSession(store, { userId: u.id, at: new Date().toISOString() });
    setCurrent(u);
    setMod('caja');
    setLastSection({});
    setPinOpen(false);
  };
  const logout = () => {
    clearSession(store);
    setCurrent(null);
  };

  const brand = (
    <div className="brand">
      {settings.logo && <img src={settings.logo} alt="" className="logo" />}
      <strong>{headerNameOf(settings)}</strong>
    </div>
  );

  if (!current) {
    return (
      <div className="app">
        <header>{brand}</header>
        <UpdateBanner />
        <main>
          <LoginView users={allowed(users)} onLogin={login} />
        </main>
      </div>
    );
  }

  // Módulos y pantallas según los permisos (access.ts); si lo elegido ya no le corresponde, lo primero que tenga.
  const modules = visibleModules(current, settings.texts);
  const nav = resolveNav(current, mod, lastSection[mod], settings.texts);
  const go = (m: AppModule, section: ModuleSection) => {
    setMod(m);
    setLastSection((prev) => ({ ...prev, [m]: section }));
    setPinOpen(false);
  };

  return (
    <div className="app">
      <header>
        {brand}
        <nav className="tabs modules" aria-label="Módulos">
          {modules.map((m) => (
            <button
              key={m.id}
              className={!pinOpen && nav?.module.id === m.id ? 'selected' : ''}
              onClick={() => go(m.id, lastSection[m.id] ?? m.sections[0].id)}
            >
              {m.label}
            </button>
          ))}
        </nav>
        <div className="row">
          <span title="Usuario que inició sesión">👤 {current.name}</span>
          <button type="button" className={`link${pinOpen ? ' selected' : ''}`} onClick={() => setPinOpen(true)}>Mi PIN</button>
          <button type="button" className="link" onClick={logout}>{onlyUserId ? 'Bloquear' : 'Cambiar de usuario'}</button>
        </div>
      </header>
      <UpdateBanner />
      <StorageAlert />
      <SessionProvider value={{ user: current, users }}>
        <main>
          {pinOpen ? (
            <ChangePinForm title={`Cambiar el PIN de ${current.name}`} userId={current.id} onDone={() => setPinOpen(false)} onCancel={() => setPinOpen(false)} />
          ) : nav ? (
            <ModuleView module={nav.module} section={nav.section} onGo={go} user={current} onTeamChanged={refreshUsers} />
          ) : (
            <p className="muted">Tu usuario no tiene permisos para ninguna pantalla. Pide al dueño que te los dé en Equipo.</p>
          )}
        </main>
      </SessionProvider>
    </div>
  );
}
