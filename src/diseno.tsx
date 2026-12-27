// Entrada de la página de desarrollo `diseno.html` (bloque 202): no entra al build de la app (vite usa index.html).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './tailwind.css';
import './styles.css';
// Bloque 206: letra del nombre «Facturo» (Manrope 800, servida por la app; se baja solo donde aparece la marca).
import '@fontsource/manrope/latin-800.css';
import { DesignCatalog } from './components/facturo/DesignCatalog';
import { DEFAULT_DARK_THEME, DEFAULT_THEME } from './domain/theme';
import { DEFAULT_STYLE } from './domain/style';
import { applyStyle, applyTheme } from './settings/applyTheme';

const dark = new URLSearchParams(location.search).get('modo') === 'oscuro';
applyTheme(dark ? DEFAULT_DARK_THEME : DEFAULT_THEME);
applyStyle(DEFAULT_STYLE);
document.body.style.background = 'var(--bg)';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DesignCatalog />
  </StrictMode>,
);
