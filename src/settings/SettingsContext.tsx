import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../domain/settings';
import { repo } from '../data';
import { activeTheme } from '../domain/theme';
import { applyStyle, applyTheme, applyTypography, prefersDark, watchPrefersDark } from './applyTheme';
import { applyFavicon } from './resizeLogo';

interface Ctx {
  settings: Settings;
  loaded: boolean;
  save: (s: Settings) => Promise<Settings>;
}

const SettingsCtx = createContext<Ctx>({ settings: DEFAULT_SETTINGS, loaded: false, save: async (s) => s });

/** Carga la configuración una vez y la comparte con toda la app; al guardar, se aplica al instante. */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    repo.getSettings().then((s) => {
      setSettings(s);
      setLoaded(true);
    });
  }, []);
  useEffect(() => {
    document.title = `${settings.businessName} · Caja`;
  }, [settings.businessName]);
  // Modo automático: sigue al celular cuando cambia de claro a oscuro (o al revés).
  const [dark, setDark] = useState(prefersDark);
  useEffect(() => watchPrefersDark(setDark), []);
  useEffect(() => {
    applyTheme(activeTheme(settings, dark));
  }, [settings.theme, settings.themeDark, settings.colorMode, dark]);
  useEffect(() => {
    applyTypography(settings.typography);
  }, [settings.typography]);
  useEffect(() => {
    applyStyle(settings.style);
  }, [settings.style]);
  useEffect(() => {
    applyFavicon(settings.logo);
  }, [settings.logo]);
  const save = useCallback(async (s: Settings) => {
    const saved = await repo.saveSettings(s);
    setSettings(saved);
    return saved;
  }, []);
  return <SettingsCtx.Provider value={{ settings, loaded, save }}>{children}</SettingsCtx.Provider>;
}

export function useSettings() {
  return useContext(SettingsCtx);
}
