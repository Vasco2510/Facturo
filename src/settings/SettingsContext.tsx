import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../domain/settings';
import { repo } from '../data';
import { activeTheme } from '../domain/theme';
import { applyStyle, applyTheme, applyTypography, prefersDark, watchPrefersDark } from './applyTheme';
import { applyFavicon } from './resizeLogo';
import { applyAppIcon } from './appIcon';
import { headerNameOf } from '../domain/texts';
import type { AppearanceSaveOptions } from '../domain/appearanceVersions';

interface Ctx {
  settings: Settings;
  loaded: boolean;
  /** `user` firma el cambio en la bitácora y en las versiones de la apariencia (bloque 146). */
  save: (s: Settings, user?: string, opts?: AppearanceSaveOptions) => Promise<Settings>;
}

const SettingsCtx = createContext<Ctx>({ settings: DEFAULT_SETTINGS, loaded: false, save: async (s) => s });

/** Carga la configuración una vez y la comparte con toda la app; al guardar, se aplica al instante. */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    repo.getSettings().then(
      (s) => {
        setSettings(s);
        setLoaded(true);
      },
      // En la nube puede fallar (sin internet): la app sigue con la configuración de fábrica en vez de quedar en blanco.
      () => setLoaded(true),
    );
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
  // Ícono y manifest propios para instalar la app con la marca del negocio (bloque 145).
  const shortName = headerNameOf(settings);
  useEffect(() => {
    if (!loaded) return;
    void applyAppIcon({ logo: settings.logo, businessName: settings.businessName, shortName, theme: settings.theme });
  }, [loaded, settings.logo, settings.businessName, shortName, settings.theme]);
  const save = useCallback(async (s: Settings, user?: string, opts?: AppearanceSaveOptions) => {
    const saved = await repo.saveSettings(s, user, opts);
    setSettings(saved);
    return saved;
  }, []);
  return <SettingsCtx.Provider value={{ settings, loaded, save }}>{children}</SettingsCtx.Provider>;
}

export function useSettings() {
  return useContext(SettingsCtx);
}
