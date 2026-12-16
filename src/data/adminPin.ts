import { verifyPin } from '../domain/pin';
import { repo } from './index';

/** Pasos sensibles en la caja (descuento, anulación, devolución, alta rápida) piden el PIN de administrador. */
export async function requireAdminPin(pin: string): Promise<void> {
  if (!(await verifyPin(pin, await repo.getAdminPinHash()))) throw new Error('PIN de administrador incorrecto');
}
