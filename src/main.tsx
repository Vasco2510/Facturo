import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CloudApp } from './components/CloudApp';
import { CloudGate } from './components/CloudGate';
import { backend, cloudClient, initData, repo } from './data';
import type { CloudClient } from './data/cloudAuth';
import { SettingsProvider } from './settings/SettingsContext';
import { startOfflineSupport } from './pwa/register';
import { preloadScanSound } from './scanner/feedback';
import './tailwind.css';
import './styles.css';

startOfflineSupport();

// Primero se abre la base del navegador (IndexedDB, con migración desde localStorage) y se leen los usuarios;
// después se muestra la app (la pantalla de ingreso o la caja si ya hay sesión en esta pestaña).
// Con VITE_BACKEND=supabase va antes la puerta de la nube (correo y contraseña) y, ya dentro, la configuración y el
// equipo se leen de la nube (bloque 176). Si algo falla, un aviso, nunca en blanco.
// Bloque 220: el pitido grabado se decodifica de entrada para que la primera lectura ya suene con él.
void preloadScanSound();

void initData().then(async () => {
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
  createRoot(document.getElementById('root')!).render(<StrictMode>{content}</StrictMode>);
});
