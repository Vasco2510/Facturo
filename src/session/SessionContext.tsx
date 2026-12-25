import { createContext, useContext } from 'react';
import { can, type PermissionId, type PermissionSubject } from '../domain/permissions';
import type { User } from '../domain/users';

/**
 * Quién está en la app y la lista de usuarios (bloque 109), para que cada pantalla muestre sus menús y
 * botones según `can` sin pasar el usuario por todas las props. Sin proveedor (pruebas): nadie.
 */
export interface SessionValue {
  user: User | null;
  users: User[];
}

const SessionContext = createContext<SessionValue>({ user: null, users: [] });

export const SessionProvider = SessionContext.Provider;

export function useSession(): SessionValue {
  return useContext(SessionContext);
}

/**
 * Sin sesión (solo en las pruebas de pantallas: la app real siempre pide entrar) se ve todo, como antes
 * del login. Sirve para pasar a las funciones de access.ts.
 */
export const NO_SESSION_SUBJECT: PermissionSubject = { id: '', role: 'owner', permissions: [], active: true };

/** Usuario para revisar permisos en una pantalla: el de la sesión o, sin sesión, uno que puede todo. */
export function useSubject(): PermissionSubject {
  return useSession().user ?? NO_SESSION_SUBJECT;
}

/** ¿El usuario de la sesión puede esto? (sin sesión: sí). */
export function useCan(): (permission: PermissionId) => boolean {
  const subject = useSubject();
  return (permission) => can(subject, permission);
}
