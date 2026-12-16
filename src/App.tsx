import { useState } from 'react';
import { CheckoutView } from './components/CheckoutView';
import { ClosingView } from './components/ClosingView';
import { HistoryView } from './components/HistoryView';
import { AdminView } from './components/admin/AdminView';
import { UpdateBanner } from './components/UpdateBanner';
import { StorageAlert } from './components/StorageAlert';
import { useSettings } from './settings/SettingsContext';

type Tab = 'caja' | 'historial' | 'cierre' | 'admin';

const TABS: { id: Exclude<Tab, 'admin'>; label: string }[] = [
  { id: 'caja', label: 'Caja' },
  { id: 'historial', label: 'Historial' },
  { id: 'cierre', label: 'Cierre' },
];

export function App() {
  const [tab, setTab] = useState<Tab>('caja');
  const [adminVisit, setAdminVisit] = useState(0);
  const { settings } = useSettings();
  const [cashier, setCashier] = useState(() => localStorage.getItem('pos-app/cashier') ?? 'Caja 1');

  return (
    <div className="app">
      <header>
        <div className="brand">
          {settings.logo && <img src={settings.logo} alt="" className="logo" />}
          <strong>{settings.businessName}</strong>
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'selected' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="row">
          <button
            className="link"
            title="Cambiar cajero"
            onClick={() => {
              const n = prompt('Nombre del cajero o caja:', cashier)?.trim();
              if (n) {
                localStorage.setItem('pos-app/cashier', n);
                setCashier(n);
              }
            }}
          >
            👤 {cashier}
          </button>
          <button className={tab === 'admin' ? 'selected' : ''} onClick={() => {
              if (tab !== 'admin') setAdminVisit((v) => v + 1);
              setTab('admin');
            }}>⚙ Admin</button>
        </div>
      </header>
      <UpdateBanner />
      <StorageAlert />
      <main>
        {tab === 'caja' && <CheckoutView cashier={cashier} />}
        {tab === 'historial' && <HistoryView />}
        {tab === 'cierre' && <ClosingView cashier={cashier} />}
        {/* key nuevo en cada visita: se pide el PIN otra vez cada vez que se entra a Admin */}
        {tab === 'admin' && <AdminView key={adminVisit} user={cashier} onExit={() => setTab('caja')} />}
      </main>
    </div>
  );
}
