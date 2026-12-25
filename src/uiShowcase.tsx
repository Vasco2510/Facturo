// Entrada de la página de desarrollo `ui-muestra.html` (bloque 201): no entra al build de la app (vite usa index.html).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './tailwind.css';
import './styles.css';
import { UiShowcase } from './components/ui/UiShowcase';
import { DEFAULT_DARK_THEME, DEFAULT_THEME } from './domain/theme';
import { DEFAULT_STYLE } from './domain/style';
import { applyStyle, applyTheme } from './settings/applyTheme';

const dark = new URLSearchParams(location.search).get('modo') === 'oscuro';
applyTheme(dark ? DEFAULT_DARK_THEME : DEFAULT_THEME);
applyStyle(DEFAULT_STYLE);
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UiShowcase dark={dark} />
  </StrictMode>,
);
