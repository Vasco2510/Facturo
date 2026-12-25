// Entrada de la página de desarrollo `diseno.html` (bloque 202): no entra al build de la app (vite usa index.html).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './tailwind.css';
import './styles.css';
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
