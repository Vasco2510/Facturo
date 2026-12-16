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

type Tab = 'caja' | 'historial' | 'cierre' | 'admin';

const TABS: { id: Exclude<Tab, 'admin'>; label: string }[] = [
  { id: 'caja', label: 'Caja' },
  { id: 'historial', label: 'Historial' },
  { id: 'cierre', label: 'Cierre' },
];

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
  // Las ventas, turnos y cierres guardan el nombre del usuario que inició sesión.
  const cashier = current.name;

  return (
    <div className="app">
      <header>
        {brand}
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'selected' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="row">
          <span title="Usuario que inició sesión">👤 {current.name}</span>
          <button type="button" className="link" onClick={logout}>Cambiar de usuario</button>
          {admin && (
            <button className={tab === 'admin' ? 'selected' : ''} onClick={() => setTab('admin')}>⚙ Admin</button>
          )}
        </div>
      </header>
      <UpdateBanner />
      <StorageAlert />
      <main>
        {tab === 'caja' && <CheckoutView cashier={cashier} />}
        {tab === 'historial' && <HistoryView />}
        {tab === 'cierre' && <ClosingView cashier={cashier} />}
        {tab === 'admin' && admin && <AdminView user={current} onExit={() => setTab('caja')} onTeamChanged={refreshUsers} />}
      </main>
    </div>
  );
}
