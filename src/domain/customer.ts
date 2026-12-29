import type { Cents, Customer, DocType } from './types';

/** SUNAT: en boletas que superan S/ 700.00 hay que identificar al comprador (DNI y nombre). */
export const ID_REQUIRED_ABOVE_CENTS: Cents = 70000;

export function idRequired(totalCents: Cents): boolean {
  return totalCents > ID_REQUIRED_ABOVE_CENTS;
}

export function isValidRUC(ruc: string): boolean {
  if (!/^(10|15|17|20)\d{9}$/.test(ruc)) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((acc, wi, i) => acc + wi * Number(ruc[i]), 0);
  let check = 11 - (sum % 11);
  if (check === 10) check = 0;
  if (check === 11) check = 1;
  return check === Number(ruc[10]);
}

export function validateDoc(docType: DocType, docNumber: string): string | null {
  const n = docNumber.trim();
  switch (docType) {
    case 'NONE':
      return null;
    case 'DNI':
      return /^\d{8}$/.test(n) ? null : 'El DNI debe tener 8 dígitos';
    case 'CE':
      return /^[A-Za-z0-9]{6,12}$/.test(n) ? null : 'El carné de extranjería debe tener de 6 a 12 caracteres';
    case 'RUC':
      return isValidRUC(n) ? null : 'RUC inválido (11 dígitos, empieza en 10, 15, 17 o 20)';
  }
}

/**
 * Cliente de la venta a partir del formulario de cobro. Sin número escrito no hay cliente aunque el selector diga DNI
 * (encontrado por la prueba en navegador del bloque 197: con DNI por defecto y vacío no se podía cobrar nada).
 * La regla de SUNAT para más de S/ 700 la sigue pidiendo `validateCustomer`.
 */
export function customerFromForm(docType: DocType, docNumber: string, name: string): Customer | null {
  const n = docNumber.trim();
  if (docType === 'NONE' || !n) return null;
  return { docType, docNumber: n, ...(name.trim() ? { name: name.trim() } : {}) };
}

/** Devuelve un mensaje de error o null si el cliente es válido para este total. */
export function validateCustomer(customer: Customer | null, totalCents: Cents): string | null {
  const docType = customer?.docType ?? 'NONE';
  if (docType === 'NONE') {
    return idRequired(totalCents) ? 'Ventas mayores a S/ 700.00 requieren documento y nombre del cliente' : null;
  }
  const err = validateDoc(docType, customer!.docNumber);
  if (err) return err;
  if (idRequired(totalCents) && !customer!.name?.trim()) {
    return 'Ventas mayores a S/ 700.00 requieren el nombre del cliente';
  }
  return null;
}
