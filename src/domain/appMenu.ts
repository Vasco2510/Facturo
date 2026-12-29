/**
 * Franja superior y menú de la app (bloque 233, diseño minimalista). La franja ocupa una sola línea: Inicio, «Nombre –
 * Rol» y el menú (☰); en pantallas anchas también los módulos. Lo de la cuenta (Mi PIN, Bloquear, el correo de la nube,
 * Salir de la nube) vive en el menú, como en las apps populares: el perfil y las preferencias no se mezclan con el
 * trabajo del día.
 */
import { ROLE_LABELS, type Role } from './permissions';

/** «Rosa – Vendedor»; si el nombre ya es el rol («Dueño»), una sola vez (bloque 248, auditoría T11). */
export function whoLine(user: { name: string; role: Role }): string {
  const name = user.name.trim();
  const role = ROLE_LABELS[user.role];
  return name.toLocaleLowerCase('es') === role.toLocaleLowerCase('es') ? name : `${name} – ${role}`;
}

/** La cuenta de la nube, si la app corre con el backend supabase. */
export interface CloudAccount {
  email: string;
  /** El primero en entrar quedó como dueño: se avisa una vez, en el menú. */
  becameOwner?: boolean;
  onSignOut: () => void;
  /** «¿Olvidaste tu PIN?» (bloque 246): revisa la contraseña de la cuenta; devuelve el problema o null. */
  verifyPassword?: (password: string) => Promise<string | null>;
}

/** Texto del botón de salida de la sesión con PIN: en la nube solo hay una persona por cuenta, así que «Bloquear». */
export function lockLabel(onlyOnePerson: boolean): string {
  return onlyOnePerson ? 'Bloquear' : 'Cambiar de usuario';
}
