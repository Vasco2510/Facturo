/**
 * Inicio (bloque 224): lo primero que se ve al entrar. Saludo, accesos rápidos según los permisos, un resumen corto
 * y dos botones grandes abajo: «Escanear» (Caja con la cámara abierta) y otro que elige cada equipo.
 */
import { useEffect, useState, type ComponentType } from 'react';
import { Activity, BarChart3, LayoutGrid, Package, PlusCircle, Receipt, ScanLine, ShoppingCart, Tag, Users } from 'lucide-react';
import { repo } from '../data';
import type { AppModule, ModuleSection } from '../domain/access';
import { localDayKey } from '../domain/closing';
import {
  SECOND_ACTIONS,
  greetingFor,
  homeSummary,
  homeTiles,
  leaveCameraIntent,
  readSecondAction,
  scanButton,
  secondButton,
  writeSecondAction,
  type HomeIcon,
  type HomeSummary,
  type HomeTile,
  type SecondAction,
} from '../domain/home';
import { formatPEN } from '../domain/money';
import { can } from '../domain/permissions';
import { storeSetup } from '../domain/storeSetup';
import type { User } from '../domain/users';
import type { KeyValueStore } from '../domain/cartStorage';
import { useSettings } from '../settings/SettingsContext';

const ICONS: Record<HomeIcon, ComponentType<{ size?: number; 'aria-hidden'?: boolean; strokeWidth?: number }>> = {
  scan: ScanLine,
  cart: ShoppingCart,
  tag: Tag,
  package: Package,
  plus: PlusCircle,
  receipt: Receipt,
  activity: Activity,
  chart: BarChart3,
  users: Users,
  grid: LayoutGrid,
};

function Icon({ name, size = 24 }: { name: HomeIcon; size?: number }) {
  const C = ICONS[name];
  return <C size={size} aria-hidden strokeWidth={1.8} />;
}

/** Hora de Lima (UTC−5, sin horario de verano). */
const limaHour = (d: Date) => (d.getUTCHours() + 19) % 24;

export function HomeView({ user, onGo, tab, device }: { user: User; onGo: (m: AppModule, s: ModuleSection) => void; tab: KeyValueStore; device: KeyValueStore }) {
  const { settings } = useSettings();
  const [second, setSecond] = useState<SecondAction>(() => readSecondAction(device));
  const [choosing, setChoosing] = useState(false);
  const [summary, setSummary] = useState<HomeSummary | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const seesDay = can(user, 'ver_movimiento_dia');
  const seesProducts = can(user, 'productos');

  useEffect(() => {
    let alive = true;
    if (seesDay) void repo.listSales(300).then((s) => alive && setSummary(homeSummary(s, localDayKey(new Date().toISOString()))));
    if (seesProducts)
      void repo.listProducts().then((ps) => {
        if (!alive) return;
        const st = storeSetup(ps);
        setPending(st.total - st.ready);
      });
    return () => {
      alive = false;
    };
  }, [user.id, seesDay, seesProducts]);

  const open = (t: HomeTile) => {
    if (t.camera) leaveCameraIntent(tab, t.camera);
    onGo(t.module, t.section);
  };

  const tiles = homeTiles(user, settings.texts);
  const scan = scanButton(user, can(user, 'vender'), settings.texts);
  const other = secondButton(user, second, settings.texts);

  return (
    <section className="home" aria-labelledby="home-title">
      <div className="home-hero">
        <p className="home-greet">{greetingFor(limaHour(new Date()))},</p>
        <h1 id="home-title">{user.name}</h1>
        {summary && (
          <p className="home-figure">
            <span>Ventas de hoy</span>
            <strong>{formatPEN(summary.salesCents)}</strong>
            <small>{summary.salesCount === 1 ? '1 venta' : `${summary.salesCount} ventas`}</small>
          </p>
        )}
      </div>

      {tiles.length > 0 && (
        <nav className="home-tiles" aria-label="Accesos rápidos">
          {tiles.map((t) => (
            <button key={t.id} type="button" className="home-tile" onClick={() => open(t)}>
              <span className="home-tile-icon"><Icon name={t.icon} /></span>
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      )}

      {pending !== null && pending > 0 && (
        <button type="button" className="home-card" onClick={() => onGo('vitrina', 'cargar')}>
          <Package size={20} aria-hidden />
          <span>
            <strong>{pending === 1 ? '1 producto por completar' : `${pending} productos por completar`}</strong>
            <small>Precio, código o activarlos: ver en Cargar mi tienda</small>
          </span>
        </button>
      )}

      {choosing && (
        <fieldset className="home-choose">
          <legend>¿Qué hace el segundo botón en este equipo?</legend>
          <div role="radiogroup" className="row">
            {SECOND_ACTIONS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={second === a.id}
                className={second === a.id ? 'selected' : ''}
                onClick={() => {
                  writeSecondAction(device, a.id);
                  setSecond(a.id);
                  setChoosing(false);
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {(scan || other) && (
        <div className={`home-actions${scan && other ? '' : ' single'}`}>
          {scan && (
            <button type="button" className="home-main primary" onClick={() => open(scan)}>
              <Icon name="scan" size={28} />
              <span>{scan.camera === 'consultar' ? 'Escanear precio' : 'Escanear'}</span>
            </button>
          )}
          {other && (
            <button type="button" className="home-main" onClick={() => open(other)}>
              <Icon name={other.icon} size={28} />
              <span>{other.label}</span>
            </button>
          )}
          <button type="button" className="link home-change" onClick={() => setChoosing((c) => !c)} aria-expanded={choosing}>
            Cambiar el segundo botón
          </button>
        </div>
      )}
    </section>
  );
}
