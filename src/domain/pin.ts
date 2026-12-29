/**
 * PIN de ingreso (6 dígitos desde el bloque 246; los de 4–5 de antes siguen sirviendo para entrar una vez).
 * OJO: en local es solo una barrera para que un cajero no entre por error. Un PIN corto
 * se puede adivinar con fuerza bruta a partir del hash; el control real de permisos llega con
 * el login y los roles de Supabase (BACKLOG, bloque 28).
 */
export const DEFAULT_PIN = '0000';
const SALT = 'pos-app/admin-pin/v1:';

/** Largo del PIN desde el bloque 246 (pedido de V45C0): 6 números. */
export const PIN_LENGTH = 6;
export const PIN_HINT = '6 dígitos numéricos';

/** Lo que sirve para ENTRAR: 6 números o un PIN de antes (4–5) que todavía no se cambió. */
export function isLoginPinFormat(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

/** Un PIN nuevo: exactamente 6 números. */
export function isValidPinFormat(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}

/** Lo que se escribe en la casilla del PIN: solo números y como mucho 6 (pegar «12 34-56» deja «123456»). */
export function pinInput(text: string): string {
  return text.replace(/\D/g, '').slice(0, PIN_LENGTH);
}

/**
 * ¿Entró con un PIN de antes (4 o 5 dígitos)? Esos siguen sirviendo para entrar, pero al entrar se pide crear uno de 6.
 */
export function needsPinUpgrade(pinUsed: string): boolean {
  return pinUsed.length !== PIN_LENGTH;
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

/** Mismo texto que `pos_pin_problem` de la base (migración 0038). */
export function pinProblem(pin: string): string | null {
  if (!isValidPinFormat(pin)) return 'El PIN debe tener 6 dígitos (solo números)';
  if (/^(\d)\1{5}$/.test(pin)) return 'Elige un PIN que no sea el mismo número seis veces';
  return null;
}

export function newPinProblem(pin: string, confirm: string): string | null {
  const problem = pinProblem(pin);
  if (problem) return problem;
  if (pin !== confirm) return 'Los dos PIN no coinciden';
  return null;
}
