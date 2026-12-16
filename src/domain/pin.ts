/**
 * PIN de la sección Admin.
 * OJO: es solo una barrera local para que un cajero no entre por error. Un PIN de 4–6 dígitos
 * se puede adivinar con fuerza bruta a partir del hash; el control real de permisos llega con
 * el login y los roles de Supabase (BACKLOG, bloque 28).
 */
export const DEFAULT_PIN = '0000';
const SALT = 'pos-app/admin-pin/v1:';

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

export async function hashPin(pin: string): Promise<string> {
  const data = new TextEncoder().encode(SALT + pin);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** storedHash null = todavía no se cambió el PIN inicial. */
export async function verifyPin(pin: string, storedHash: string | null): Promise<boolean> {
  if (storedHash == null) return pin === DEFAULT_PIN;
  return (await hashPin(pin)) === storedHash;
}

export function newPinProblem(pin: string, confirm: string): string | null {
  if (!isValidPinFormat(pin)) return 'El PIN debe tener de 4 a 6 dígitos';
  if (pin === DEFAULT_PIN) return 'Elige un PIN distinto de 0000';
  if (pin !== confirm) return 'Los dos PIN no coinciden';
  return null;
}
