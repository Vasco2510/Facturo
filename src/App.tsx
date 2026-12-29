import { navDirection, navPosition, type NavDirection } from './domain/navMotion';
import { AppMenu } from './components/AppMenu';
import { whoLine, type CloudAccount } from './domain/appMenu';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChangePinForm, LoginView } from './components/LoginView';
import { ModuleView } from './components/ModuleView';
import { HomeView } from './components/HomeView';
import { UpdateBanner } from './components/UpdateBanner';
import { StorageAlert } from './components/StorageAlert';
import { repo } from './data';
import { clearSession, readSession, sessionUser, writeSession } from './domain/login';
import type { KeyValueStore } from './domain/cartStorage';
import type { User } from './domain/users';
import { useSettings } from './settings/SettingsContext';
import { SessionProvider } from './session/SessionContext';
import { APP_MODULES, resolveNav, visibleModules, type AppModule, type ModuleSection } from './domain/access';
import { headerNameOf } from './domain/texts';
import {
  clearRemembered,
  readRemembered,
  readRememberHours,
  rememberedStillValid,
  startRemembered,
  touchRemembered,
  withNav,
  writeRemembered,
  type RememberedSession,
} from './domain/rememberedSession';
import { Ico } from './components/Ico';
import { BottomNav, SideNav } from './components/AppNav';
import { showBottomNav } from './domain/appShell';
import { EXIT_WINDOW_MS, backStep, leavePlace, showBackArrow, type BackStep, type NavPlace } from './domain/backNav';
import { haptic } from './domain/haptics';
import { backStack, useBackClose, useOverlayCount } from './session/backStack';
import { ScannerProvider } from './scanner/ScannerContext';
import { ScanPeek } from './components/ScanPeek';
import { leaveScanIntent } from './domain/home';

/** Memoria de la pestaña (sessionStorage) o del equipo (localStorage). Sin ellos (pruebas), una memoria de paso. */
function browserStore(kind: 'sessionStorage' | 'localStorage'): KeyValueStore {
  try {
    const g = globalThis as { sessionStorage?: KeyValueStore; localStorage?: KeyValueStore };
    const s = g[kind];
    if (s) return s;
  } catch {
    /* almacenamiento bloqueado */
  }
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}
const sessionStore = () => browserStore('sessionStorage');

const MODULE_IDS: readonly AppModule[] = APP_MODULES.map((m) => m.id);

/**
 * Bloque 221: dónde vive la sesión recordada según la preferencia de este equipo (0 = solo la pestaña). Se lee cada
 * vez, así el cambio en Equipo › Configuración vale desde el siguiente paso.
 */
function rememberTarget(tab: KeyValueStore, device: KeyValueStore) {
  const hours = readRememberHours(device);
  return { hours, store: hours > 0 ? device : tab };
}

/** Al abrir la app: la sesión recordada si sigue en plazo y la persona sigue activa; si no, la de la pestaña. */
function initialSession(tab: KeyValueStore, device: KeyValueStore, users: User[]) {
  const { hours, store } = rememberTarget(tab, device);
  const rem = readRemembered(store);
  if (rememberedStillValid(rem, new Date(), hours)) {
    const user = sessionUser({ userId: rem.userId, at: rem.at }, users);
    if (user) {
      const module = MODULE_IDS.find((m) => m === rem.module) ?? 'caja';
      // Bloque 224: sin lugar guardado (o estaba en Inicio) se vuelve a Inicio.
      const home = !rem.module || rem.module === 'inicio';
      return { user, rem, module, home, sections: (rem.sections ?? {}) as Partial<Record<AppModule, ModuleSection>> };
    }
  }
  clearRemembered(device, tab); // vencida o de alguien que ya no puede entrar
  return { user: sessionUser(readSession(tab), users), rem: null, module: 'caja' as AppModule, home: true, sections: {} };
}

/**
 * `initialUsers` llega ya leído (main.tsx) para que la pantalla de ingreso aparezca sin esperar. `onlyUserId` (nube,
 * bloque 176): la persona de la cuenta de Supabase; es la única que puede entrar con su PIN en este equipo (para
 * cambiar de persona se sale de la nube).
 */
export function App({ initialUsers, onlyUserId, account }: { initialUsers: User[]; onlyUserId?: string; account?: CloudAccount }) {
  const [store] = useState(sessionStore);
  const [device] = useState(() => browserStore('localStorage'));
  const [users, setUsers] = useState(initialUsers);
  const [menuOpen, setMenuOpen] = useState(false);
  // Bloque 268: código del lector leído en una pantalla que no escanea → consulta de precio.
  const [peek, setPeek] = useState<string | null>(null);
  const closePeek = useCallback(() => setPeek(null), []);
  const [motion, setMotion] = useState<{ place: number; dir: NavDirection }>({ place: Number.NaN, dir: 'igual' });
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  // Bloque 240: recorrido de pantallas para «atrás» (flecha y botón del celular) y el aviso antes de salir.
  const [trail, setTrail] = useState<NavPlace[]>([]);
  const [exitUntil, setExitUntil] = useState(0);
  const [exitHint, setExitHint] = useState(false);
  const overlays = useOverlayCount();
  useBackClose(menuOpen, closeMenu);
  const backRef = useRef<() => BackStep['do']>(() => 'cerrar');
  const allowed = (list: User[]) => (onlyUserId ? list.filter((u) => u.id === onlyUserId) : list);
  const [start] = useState(() => initialSession(store, device, allowed(initialUsers)));
  const [current, setCurrent] = useState<User | null>(start.user);
  // Módulo elegido y la última pantalla vista en cada módulo; «Mi PIN» se abre aparte. Con sesión recordada, donde estaba.
  const [mod, setMod] = useState<AppModule>(start.module);
  const [lastSection, setLastSection] = useState<Partial<Record<AppModule, ModuleSection>>>(start.sections);
  // Bloque 224: Inicio no es un módulo; es la llegada después del PIN y el botón «Inicio» de la cabecera.
  const [home, setHome] = useState(start.home);
  const remembered = useRef<RememberedSession | null>(start.rem);
  // Quien ya estaba dentro (sesión de la pestaña de antes del bloque 221) pasa a tener sesión recordada.
  useEffect(() => {
    if (start.user && !remembered.current) remember(startRemembered(start.user.id, new Date()));
  }, []);
  const [pinOpen, setPinOpen] = useState(false);
  // Bloque 240: el «atrás» del celular no sale de Facturo. Hay siempre una entrada extra en el historial; al tocar
  // atrás el navegador la consume, la app hace su «atrás» y la vuelve a poner. Solo «salir» (dos veces en Inicio) no
  // la repone: así se puede salir a propósito.
  useEffect(() => {
    if (!current) return;
    const arm = () => window.history.pushState({ facturo: 'atras' }, '');
    if ((window.history.state as { facturo?: string } | null)?.facturo !== 'atras') arm();
    const onPop = () => {
      if (backRef.current() === 'salir') window.history.back();
      else arm();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [current?.id]);
  const { settings } = useSettings();

  // Al cambiar de usuario se vuelve a leer la lista (nombres, PIN o permisos pudieron cambiar).
  useEffect(() => {
    let alive = true;
    void repo.listUsers().then((list) => {
      if (!alive) return;
      setUsers(list);
      setCurrent((c) => (c ? sessionUser({ userId: c.id, at: '' }, list) : c));
    });
    return () => {
      alive = false;
    };
  }, [current?.id]);

  // Tras un cambio en Equipo: nombres y permisos nuevos (también los propios) sin volver a entrar.
  const refreshUsers = () => {
    void repo.listUsers().then((list) => {
      setUsers(list);
      setCurrent((c) => (c ? sessionUser({ userId: c.id, at: '' }, list) : c));
    });
  };
  const remember = (next: RememberedSession) => {
    remembered.current = next;
    const { hours, store: target } = rememberTarget(store, device);
    if (hours === 0) clearRemembered(device);
    writeRemembered(target, next);
  };
  const login = (u: User) => {
    writeSession(store, { userId: u.id, at: new Date().toISOString() });
    remember(startRemembered(u.id, new Date()));
    setCurrent(u);
    setMod('caja');
    setHome(true);
    setLastSection({});
    setPinOpen(false);
  };
  const logout = () => {
    clearSession(store);
    clearRemembered(store, device);
    remembered.current = null;
    setCurrent(null);
  };

  // Bloque 221: cada toque o tecla cuenta como actividad (como mucho una escritura por minuto). Al volver a la app
  // después del plazo, la sesión se cierra y se pide el PIN.
  useEffect(() => {
    if (!current) return;
    const onActivity = () => {
      const rem = remembered.current;
      if (!rem) return;
      const now = new Date();
      const { hours } = rememberTarget(store, device);
      if (!rememberedStillValid(rem, now, hours)) return logout();
      const next = touchRemembered(rem, now);
      if (next) remember(next);
    };
    const onVisible = () => document.visibilityState === 'visible' && onActivity();
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [current?.id]);

  const brand = (
    <div className="brand">
      {settings.logo && <img src={settings.logo} alt="" className="logo" />}
      <strong>{headerNameOf(settings)}</strong>
    </div>
  );

  if (!current) {
    return (
      <div className="app">
        <header>{brand}</header>
        <UpdateBanner />
        <main>
          <LoginView users={allowed(users)} onLogin={login} recovery={account?.verifyPassword ? { verifyPassword: account.verifyPassword } : undefined} />
        </main>
      </div>
    );
  }

  // Módulos y pantallas según los permisos (access.ts); si lo elegido ya no le corresponde, lo primero que tenga.
  const modules = visibleModules(current, settings.texts);
  const nav = resolveNav(current, mod, lastSection[mod], settings.texts);
  // Bloque 236: dirección del cambio de pantalla y subida suave al principio de la pantalla nueva.
  const place = pinOpen ? -1 : home ? navPosition(modules, 'inicio') : nav ? navPosition(modules, nav.module.id, nav.section) : 0;
  if (motion.place !== place) setMotion({ place, dir: Number.isNaN(motion.place) ? 'igual' : navDirection(motion.place, place) });
  const toTop = () => typeof window !== 'undefined' && window.scrollY > 0 && window.scrollTo({ top: 0, behavior: 'smooth' });
  const here: NavPlace = pinOpen ? { kind: 'pin' } : home || !nav ? { kind: 'inicio' } : { kind: 'pantalla', module: nav.module.id, section: nav.section };
  const go = (m: AppModule, section: ModuleSection, record = true) => {
    if (record) setTrail((t) => leavePlace(t, here, { kind: 'pantalla', module: m, section }));
    if (remembered.current) remember(withNav(remembered.current, m, section, new Date()));
    setMod(m);
    setHome(false);
    setLastSection((prev) => ({ ...prev, [m]: section }));
    setPinOpen(false);
    toTop();
  };
  const goHome = (record = true) => {
    if (record) setTrail([]);
    if (remembered.current) remember({ ...remembered.current, module: 'inicio', lastActive: new Date().toISOString() });
    setHome(true);
    setPinOpen(false);
    toTop();
  };
  const openPin = () => {
    setTrail((t) => leavePlace(t, here, { kind: 'pin' }));
    setPinOpen(true);
  };
  /** «Atrás»: cierra lo abierto, vuelve a la pantalla anterior, o en Inicio avisa antes de salir (domain/backNav.ts). */
  const doBack = (): BackStep['do'] => {
    const step = backStep({ overlays: backStack.size(), trail, here, now: Date.now(), exitArmedUntil: exitUntil });
    if (step.do === 'cerrar') backStack.closeTop();
    else if (step.do === 'ir') {
      setTrail(step.trail);
      if (step.place.kind === 'inicio') goHome(false);
      else if (step.place.kind === 'pin') setPinOpen(true);
      else go(step.place.module as AppModule, step.place.section as ModuleSection, false);
    } else if (step.do === 'avisar-salida') {
      haptic('aviso');
      setExitUntil(step.until);
      setExitHint(true);
      window.setTimeout(() => setExitHint(false), EXIT_WINDOW_MS);
    }
    return step.do;
  };
  backRef.current = doBack;

  // Bloque 256: barra lateral en PC, barra inferior en el celular (domain/appShell.ts).
  const navCurrent = pinOpen ? null : home || !nav ? { module: 'inicio' as const } : { module: nav.module.id, section: nav.section };
  const goModule = (m: AppModule) => go(m, lastSection[m] ?? modules.find((x) => x.id === m)!.sections[0].id);
  const bottom = showBottomNav(pinOpen ? { kind: 'pin' } : home || !nav ? { kind: 'inicio' } : { kind: 'pantalla', section: nav.section });

  const canSell = modules.some((m) => m.id === 'caja' && m.sections.some((x) => x.id === 'vender'));
  const sellScanned = (code: string) => {
    leaveScanIntent(store, code);
    setPeek(null);
    go('caja', 'vender');
  };

  return (
    <ScannerProvider fallback={pinOpen || menuOpen ? undefined : setPeek}>
    <div className={`app shell${bottom ? ' has-bnav' : ''}`}>
      <SideNav modules={modules} current={navCurrent} onHome={() => goHome()} onModule={goModule} onSection={(m, s) => go(m, s)} brand={brand} inert={menuOpen} />
      <div className="shell-main">
      {/* Bloque 233: una sola línea. Atrás · Inicio · «Nombre – Rol» · menú. Los módulos van en las barras (bloque 256). */}
      <header className="topbar" inert={menuOpen || undefined}>
        {showBackArrow(here, overlays) && (
          <button type="button" className="topbar-back" onClick={() => void doBack()} aria-label="Atrás" title="Atrás">
            <Ico name="atras" />
          </button>
        )}
        <button type="button" className={`topbar-home${!pinOpen && home ? ' selected' : ''}`} onClick={() => goHome()} aria-label="Inicio" title="Inicio">
          {settings.logo ? <img src={settings.logo} alt="" className="logo" /> : <Ico name="inicio" />}
        </button>
        <span className="topbar-who">{whoLine(current)}</span>
        <button type="button" className="topbar-menu" aria-label="Menú" aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls="app-menu" onClick={() => setMenuOpen(true)}>
          <Ico name="menu" />
        </button>
      </header>
      {menuOpen && (
        <AppMenu
          user={current}
          modules={modules}
          current={home ? 'inicio' : nav?.module.id ?? 'inicio'}
          canConfigure={modules.some((m) => m.id === 'equipo' && m.sections.some((x) => x.id === 'configuracion'))}
          onlyOnePerson={Boolean(onlyUserId)}
          account={account}
          onHome={() => goHome()}
          onModule={goModule}
          onConfigure={() => go('equipo', 'configuracion')}
          onPin={openPin}
          onLock={logout}
          onClose={closeMenu}
        />
      )}
      {exitHint && <p className="back-hint" role="status">Toca atrás otra vez para salir de Facturo</p>}
      <UpdateBanner />
      <StorageAlert />
      <SessionProvider value={{ user: current, users }}>
        <main inert={menuOpen || undefined}>
          {/* Bloque 236: la pantalla nueva entra desde abajo (hacia adelante) o desde arriba (hacia atrás). */}
          <div key={place} className={`nav-enter nav-${motion.dir}`}>
            {pinOpen ? (
              <ChangePinForm title={`Cambiar el PIN de ${current.name}`} userId={current.id} onDone={() => setPinOpen(false)} onCancel={() => setPinOpen(false)} />
            ) : home && nav ? (
              <HomeView user={current} onGo={go} tab={store} device={device} />
            ) : nav ? (
              <ModuleView module={nav.module} section={nav.section} onGo={go} user={current} onTeamChanged={refreshUsers} />
            ) : (
              <p className="muted">Tu usuario no tiene permisos para ninguna pantalla. Pide al dueño que te los dé en Equipo.</p>
            )}
          </div>
        </main>
      </SessionProvider>
      </div>
      {bottom && <BottomNav modules={modules} current={navCurrent} onHome={() => goHome()} onModule={goModule} inert={menuOpen} />}
      {peek && <ScanPeek code={peek} onSell={canSell ? sellScanned : undefined} onClose={closePeek} />}
    </div>
    </ScannerProvider>
  );
}
