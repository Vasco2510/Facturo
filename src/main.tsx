import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initData, repo } from './data';
import { SettingsProvider } from './settings/SettingsContext';
import { startOfflineSupport } from './pwa/register';
import './styles.css';

startOfflineSupport();

// Primero se abre la base del navegador (IndexedDB, con migración desde localStorage) y se leen los usuarios;
// después se muestra la app (la pantalla de ingreso o la caja si ya hay sesión en esta pestaña).
void initData().then(async () => {
  const users = await repo.listUsers();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <SettingsProvider>
        <App initialUsers={users} />
      </SettingsProvider>
    </StrictMode>,
  );
});
