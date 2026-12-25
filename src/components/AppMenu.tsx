import { useEffect, useRef } from 'react';
import type { AppModule, ModuleSection } from '../domain/access';
import { lockLabel, whoLine, type CloudAccount } from '../domain/appMenu';
import type { Role } from '../domain/permissions';
import { Ico } from './Ico';

interface Props {
  user: { name: string; role: Role };
  modules: { id: AppModule; label: string; sections: { id: ModuleSection }[] }[];
  current: AppModule | 'inicio';
  /** Equipo › Configuración, si el usuario la puede ver. */
  canConfigure: boolean;
  onlyOnePerson: boolean;
  account?: CloudAccount;
  onHome: () => void;
  onModule: (m: AppModule) => void;
  onConfigure: () => void;
  onPin: () => void;
  onLock: () => void;
  onClose: () => void;
}

/**
 * Menú de la app (bloque 233): ir a otro módulo y todo lo de la cuenta (Mi PIN, Bloquear, la nube). Se cierra con
 * Escape, con la ✕ o tocando fuera; el foco entra al abrir.
 */
export function AppMenu({ user, modules, current, canConfigure, onlyOnePerson, account, onHome, onModule, onConfigure, onPin, onLock, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const pick = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <div className="app-menu-scrim" onClick={onClose}>
      <div ref={panel} id="app-menu" className="app-menu" role="dialog" aria-modal="true" aria-label="Menú" onClick={(e) => e.stopPropagation()}>
        <div className="app-menu-head">
          <strong>{whoLine(user)}</strong>
          <button type="button" className="icon-only" aria-label="Cerrar el menú" onClick={onClose}><Ico name="cerrar" /></button>
        </div>
        <nav aria-label="Ir a">
          <ul className="app-menu-list">
            <li><button type="button" className={current === 'inicio' ? 'selected' : ''} onClick={pick(onHome)}><Ico name="inicio" /> Inicio</button></li>
            {modules.map((m) => (
              <li key={m.id}>
                <button type="button" className={current === m.id ? 'selected' : ''} onClick={pick(() => onModule(m.id))}>{m.label}</button>
              </li>
            ))}
          </ul>
        </nav>
        <section aria-label="Mi cuenta" className="app-menu-account">
          <h2 className="app-menu-title">Mi cuenta</h2>
          {account && (
            <p className="muted app-menu-mail">
              {account.email}
              {account.becameOwner && <><br />Quedaste como dueño del negocio.</>}
            </p>
          )}
          <ul className="app-menu-list">
            <li><button type="button" onClick={pick(onPin)}><Ico name="llave" /> Mi PIN</button></li>
            {canConfigure && <li><button type="button" onClick={pick(onConfigure)}><Ico name="ajustes" /> Configuración</button></li>}
            <li><button type="button" onClick={pick(onLock)}><Ico name="candado" /> {lockLabel(onlyOnePerson)}</button></li>
            {account && <li><button type="button" onClick={pick(account.onSignOut)}><Ico name="salir" /> Salir de la nube</button></li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
