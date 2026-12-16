import { useState } from 'react';
import { repo } from '../data';
import { ACTION_PERMISSION, authorize, authorizedByText, authorizerChoices, needsPin, type AuthorizedAction } from '../domain/authorize';
import { permissionById } from '../domain/permissions';
import type { User } from '../domain/users';
import { useSession } from '../session/SessionContext';

export interface Authorization {
  /** Quién autorizó. */
  user: User;
  /** Texto a guardar como responsable (ej.: «Dueño (pidió Ana)»). */
  by: string;
}

/**
 * Elegir quién autoriza un paso sensible y su PIN (bloque 109). Reemplaza al «PIN de administrador».
 * `fields` se pone dentro del formulario y `check()` se llama al confirmar: devuelve la autorización
 * o lanza un Error con el motivo en español.
 */
export function useAuthorizer(action: AuthorizedAction, onEnter?: () => void) {
  const { user: current, users } = useSession();
  const permission = ACTION_PERMISSION[action];
  const choices = authorizerChoices(users, permission, current);
  const [authorizerId, setAuthorizerId] = useState(() => choices[0]?.id ?? '');
  const [pin, setPin] = useState('');
  const chosen = choices.find((u) => u.id === authorizerId) ?? null;
  const pinNeeded = needsPin(chosen, current);

  async function check(): Promise<Authorization> {
    // Se vuelve a leer la lista: el PIN o los permisos pudieron cambiar desde que se abrió la pantalla.
    const fresh = await repo.listUsers();
    const r = await authorize({ users: fresh, current, authorizerId, permission, pin, store: window.localStorage, now: new Date() });
    setPin('');
    if (!r.ok) throw new Error(r.error);
    return { user: r.user, by: authorizedByText(r.user, current) };
  }

  const fields = choices.length === 0 ? (
    <p className="error">Nadie con permiso para «{permissionById(permission).label}» puede autorizarlo.</p>
  ) : (
    <div className="authorizer">
      <label className="field">
        {`Autoriza (${permissionById(permission).label.toLocaleLowerCase('es-PE')})`}
        <select value={authorizerId} onChange={(e) => { setAuthorizerId(e.target.value); setPin(''); }}>
          {choices.map((u) => (
            <option key={u.id} value={u.id}>{u.name}{current && u.id === current.id ? ' (tú)' : ''}</option>
          ))}
        </select>
      </label>
      {pinNeeded ? (
        <label className="field">
          {`PIN de ${chosen?.name ?? 'quien autoriza'}`}
          <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onEnter?.()} />
        </label>
      ) : (
        <small className="muted">Tienes este permiso: autorizas tú.</small>
      )}
    </div>
  );

  return { fields, check, available: choices.length > 0 };
}
