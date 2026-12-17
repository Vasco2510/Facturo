import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CloudGate } from './components/CloudGate';
import { backend, cloudClient, initData, repo } from './data';
import type { CloudClient } from './data/cloudAuth';
import { SettingsProvider } from './settings/SettingsContext';
import { startOfflineSupport } from './pwa/register';
import './styles.css';

startOfflineSupport();

// Primero se abre la base del navegador (IndexedDB, con migración desde localStorage) y se leen los usuarios;
// después se muestra la app (la pantalla de ingreso o la caja si ya hay sesión en esta pestaña).
// Con VITE_BACKEND=supabase va antes la puerta de la nube (correo y contraseña); si algo falla, un aviso, nunca en blanco.
void initData().then(async () => {
  const users = await repo.listUsers();
  let content: ReactNode = <App initialUsers={users} />;
  if (backend.kind === 'error') {
    content = <CloudGate client={null} configError={backend.message}>{content}</CloudGate>;
  } else if (backend.kind === 'supabase') {
    let client: CloudClient | null = null;
    let problem: string | undefined;
    try {
      client = await cloudClient();
    } catch (e) {
      problem = `No se pudo cargar la conexión con la nube (${String(e)}). Revisa el internet y vuelve a abrir la app.`;
    }
    content = <CloudGate client={client} configError={problem}>{content}</CloudGate>;
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <SettingsProvider>{content}</SettingsProvider>
    </StrictMode>,
  );
});
