import { useEffect, useState } from 'react';
import { CheckoutView } from './components/CheckoutView';
import { ClosingView } from './components/ClosingView';
import { HistoryView } from './components/HistoryView';
import { LoginView } from './components/LoginView';
import { AdminView } from './components/admin/AdminView';
import { UpdateBanner } from './components/UpdateBanner';
import { StorageAlert } from './components/StorageAlert';
import { repo } from './data';
import { canEnterAdmin, clearSession, readSession, sessionUser, writeSession } from './domain/login';
import type { KeyValueStore } from './domain/cartStorage';
import type { User } from './domain/users';
import { useSettings } from './settings/SettingsContext';
import { SessionProvider } from './session/SessionContext';
import { visibleAppTabs, type AppTab } from './domain/access';
import { can } from './domain/permissions';

type Tab = AppTab | 'admin';

/** La sesión vive en sessionStorage: se pierde al cerrar la pestaña. Sin él (pruebas), una memoria de paso. */
function sessionStore(): KeyValueStore {
  const g = globalThis as { sessionStorage?: KeyValueStore };
  if (g.sessionStorage) return g.sessionStorage;
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

/** `initialUsers` llega ya leído (main.tsx) para que la pantalla de ingreso aparezca sin esperar. */
export function App({ initialUsers }: { initialUsers: User[] }) {
  const [store] = useState(sessionStore);
  const [users, setUsers] = useState(initialUsers);
  const [current, setCurrent] = useState<User | null>(() => sessionUser(readSession(store), initialUsers));
  const [tab, setTab] = useState<Tab>('caja');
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
    setTab('caja');
  };
  const logout = () => {
    clearSession(store);
    setCurrent(null);
  };

  const brand = (
    <div className="brand">
      {settings.logo && <img src={settings.logo} alt="" className="logo" />}
      <strong>{settings.businessName}</strong>
    </div>
  );

  if (!current) {
    return (
      <div className="app">
        <header>{brand}</header>
        <UpdateBanner />
        <main>
          <LoginView users={users} onLogin={login} />
        </main>
      </div>
    );
  }

  const admin = canEnterAdmin(current);
  // Pestañas según los permisos (bloque 109); si la elegida ya no le corresponde, la primera que tenga.
  const tabs = visibleAppTabs(current);
  const shown: Tab | null = tab === 'admin' ? (admin ? 'admin' : tabs[0]?.id ?? null) : tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? (admin ? 'admin' : null);
  // Las ventas, turnos y cierres guardan el nombre del usuario que inició sesión.
  const cashier = current.name;

  return (
    <div className="app">
      <header>
        {brand}
        <nav className="tabs">
          {tabs.map((t) => (
            <button key={t.id} className={shown === t.id ? 'selected' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="row">
          <span title="Usuario que inició sesión">👤 {current.name}</span>
          <button type="button" className="link" onClick={logout}>Cambiar de usuario</button>
          {admin && (
            <button className={shown === 'admin' ? 'selected' : ''} onClick={() => setTab('admin')}>⚙ Admin</button>
          )}
        </div>
      </header>
      <UpdateBanner />
      <StorageAlert />
      <SessionProvider value={{ user: current, users }}>
        <main>
          {shown === null && <p className="muted">Tu usuario no tiene permisos para ninguna pantalla. Pide al dueño que te los dé en Equipo.</p>}
          {shown === 'caja' && <CheckoutView cashier={cashier} />}
          {shown === 'historial' && <HistoryView />}
          {shown === 'cierre' && <ClosingView cashier={cashier} showDay={can(current, 'ver_movimiento_dia')} />}
          {shown === 'admin' && <AdminView user={current} onExit={() => setTab('caja')} onTeamChanged={refreshUsers} />}
        </main>
      </SessionProvider>
    </div>
  );
}
