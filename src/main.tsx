import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initData } from './data';
import { SettingsProvider } from './settings/SettingsContext';
import { startOfflineSupport } from './pwa/register';
import './styles.css';

startOfflineSupport();

// Primero se abre la base del navegador (IndexedDB, con migración desde localStorage); después se muestra la app.
void initData().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <SettingsProvider>
        <App />
      </SettingsProvider>
    </StrictMode>,
  );
});
