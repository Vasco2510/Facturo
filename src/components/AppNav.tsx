/**
 * Bloque 256: navegación como en las apps del mercado. En PC una barra lateral fija (marca, Inicio, módulos y las
 * pantallas del módulo abierto); en el celular una barra inferior (Inicio y hasta 4 módulos; el resto en el menú).
 * Cuál se ve lo decide el CSS por ancho; qué botones lleva, `domain/appShell.ts`.
 */
import type { ReactNode } from 'react';
import type { AppModule, ModuleSection, VisibleModule } from '../domain/access';
import { bottomNavItems } from '../domain/appShell';
import { Ico, type IcoName } from './Ico';

const ICON_OF: Record<string, IcoName> = { caja: 'caja', etiqueta: 'etiqueta', paquete: 'paquete', cuaderno: 'cuaderno', dinero: 'dinero', equipo: 'equipo' };
const iconOf = (m: VisibleModule): IcoName => ICON_OF[m.icon] ?? 'inicio';

interface NavProps {
  modules: readonly VisibleModule[];
  /** Lo abierto: 'inicio' o el módulo y la pantalla; nada cuando se cambia el PIN. */
  current: { module: AppModule | 'inicio'; section?: ModuleSection } | null;
  onHome: () => void;
  onModule: (m: AppModule) => void;
  inert?: boolean;
}

const page = (on: boolean) => (on ? ('page' as const) : undefined);

export function SideNav({ modules, current, onHome, onModule, onSection, brand, inert }: NavProps & {
  onSection: (m: AppModule, s: ModuleSection) => void;
  brand: ReactNode;
}) {
  return (
    <aside className="side-nav" inert={inert || undefined}>
      <div className="side-brand">{brand}</div>
      <nav aria-label="Módulos">
        <ul className="side-list">
          <li>
            <button type="button" className={current?.module === 'inicio' ? 'selected' : ''} aria-current={page(current?.module === 'inicio')} onClick={onHome}>
              <Ico name="inicio" /> <span>Inicio</span>
            </button>
          </li>
          {modules.map((m) => {
            const open = current?.module === m.id;
            return (
              <li key={m.id}>
                <button type="button" className={open ? 'selected' : ''} aria-current={page(open && m.sections.length === 1)} onClick={() => onModule(m.id)}>
                  <Ico name={iconOf(m)} /> <span>{m.label}</span>
                </button>
                {open && m.sections.length > 1 && (
                  <nav aria-label={`Pantallas de ${m.label}`}>
                    <ul className="side-sections">
                      {m.sections.map((s) => (
                        <li key={s.id}>
                          <button type="button" className={current?.section === s.id ? 'selected' : ''} aria-current={page(current?.section === s.id)} onClick={() => onSection(m.id, s.id)}>
                            {s.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </nav>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}

export function BottomNav({ modules, current, onHome, onModule, inert }: NavProps) {
  const { items } = bottomNavItems(modules, current?.module);
  return (
    <nav className="bottom-nav" aria-label="Módulos" inert={inert || undefined}>
      <button type="button" className={current?.module === 'inicio' ? 'selected' : ''} aria-current={page(current?.module === 'inicio')} onClick={onHome}>
        <Ico name="inicio" />
        <span>Inicio</span>
      </button>
      {items.map((m) => (
        <button key={m.id} type="button" className={current?.module === m.id ? 'selected' : ''} aria-current={page(current?.module === m.id)} onClick={() => onModule(m.id)}>
          <Ico name={iconOf(m)} />
          <span>{m.label}</span>
        </button>
      ))}
    </nav>
  );
}
