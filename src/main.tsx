import { lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CloudApp } from './components/CloudApp';
import { CloudGate } from './components/CloudGate';
import { backend, cloudClient, demoMode, initData, repo } from './data';
import { DemoBanner } from './components/DemoBanner';
import { BOLETA_HASH } from './domain/boletaLink';
import { LIVE_HASH } from './domain/liveCart';
import type { CloudClient } from './data/cloudAuth';
import { SettingsProvider } from './settings/SettingsContext';
import { startOfflineSupport } from './pwa/register';
import { preloadScanSound } from './scanner/feedback';
import './tailwind.css';
import './styles.css';
// Bloque 206: letra del nombre «Facturo» (Manrope 800, servida por la app; se baja solo donde aparece la marca).
import '@fontsource/manrope/latin-800.css';

startOfflineSupport();

// Primero se abre la base del navegador (IndexedDB, con migración desde localStorage) y se leen los usuarios;
// después se muestra la app (la pantalla de ingreso o la caja si ya hay sesión en esta pestaña).
// Con VITE_BACKEND=supabase va antes la puerta de la nube (correo y contraseña) y, ya dentro, la configuración y el
// equipo se leen de la nube (bloque 176). Si algo falla, un aviso, nunca en blanco.
// Bloque 220: el pitido grabado se decodifica de entrada para que la primera lectura ya suene con él.
void preloadScanSound();

// Bloque 249: el enlace del QR «llévate tu boleta» abre solo la boleta (viene en el #fragmento), sin ingresar a la app
// ni abrir sus datos: es lo que ve el cliente en su celular.
const BoletaPublic = lazy(() => import('./components/BoletaPublic'));
// Bloque 255: el QR de la Caja abre la compra en vivo del cliente, también sin ingresar a la app.
const LiveCartPublic = lazy(() => import('./components/LiveCartPublic'));
const publicHash = window.location.hash.startsWith(BOLETA_HASH) || window.location.hash.startsWith(LIVE_HASH);
if (publicHash) {
  // Otro enlace en la misma pestaña (solo cambia el #): se vuelve a leer desde cero.
  window.addEventListener('hashchange', () => window.location.reload());
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Suspense fallback={null}>
        {window.location.hash.startsWith(LIVE_HASH) ? <LiveCartPublic hash={window.location.hash} /> : <BoletaPublic hash={window.location.hash} />}
      </Suspense>
    </StrictMode>,
  );
} else {
  // Bloque 218: la demo arma su historia al abrir (unos segundos): se avisa en vez de mostrar la pantalla en blanco.
  if (demoMode) document.getElementById('root')!.textContent = 'Preparando la tienda demo…';
  void start();
}

async function start() {
  await initData();
  let content: ReactNode;
  if (backend.kind === 'error') {
    content = <CloudGate client={null} configError={backend.message}>{null}</CloudGate>;
  } else if (backend.kind === 'supabase') {
    let client: CloudClient | null = null;
    let problem: string | undefined;
    try {
      client = await cloudClient();
    } catch (e) {
      problem = `No se pudo cargar la conexión con la nube (${String(e)}). Revisa el internet y vuelve a abrir la app.`;
    }
    content = (
      <CloudGate client={client} configError={problem}>
        {(profile, account) => (
          <SettingsProvider>
            <CloudApp profile={profile} account={account} />
          </SettingsProvider>
        )}
      </CloudGate>
    );
  } else {
    const users = await repo.listUsers();
    content = (
      <SettingsProvider>
        <App initialUsers={users} />
      </SettingsProvider>
    );
  }
  const root = document.getElementById('root')!;
  root.textContent = '';
  createRoot(root).render(<StrictMode>{demoMode && <DemoBanner />}{content}</StrictMode>);
}
