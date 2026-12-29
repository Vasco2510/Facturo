import { describe, expect, it } from 'vitest';
import { customerFromForm, validateCustomer } from './customer';

describe('customerFromForm', () => {
  it('sin número escrito no hay cliente, aunque el selector diga DNI (venta rápida de bodega)', () => {
    expect(customerFromForm('DNI', '', '')).toBeNull();
    expect(customerFromForm('DNI', '   ', 'Ana')).toBeNull();
    expect(validateCustomer(customerFromForm('DNI', '', ''), 1110)).toBeNull();
  });

  it('con número arma el cliente y lo valida', () => {
    expect(customerFromForm('DNI', ' 12345678 ', ' Ana ')).toEqual({ docType: 'DNI', docNumber: '12345678', name: 'Ana' });
    expect(customerFromForm('RUC', '20100070970', '')).toEqual({ docType: 'RUC', docNumber: '20100070970' });
    expect(validateCustomer(customerFromForm('DNI', '1234', ''), 1110)).toBe('El DNI debe tener 8 dígitos');
  });

  it('sobre S/ 700 sigue pidiendo documento y nombre', () => {
    expect(validateCustomer(customerFromForm('DNI', '', ''), 70001)).toMatch(/requieren documento/);
    expect(validateCustomer(customerFromForm('DNI', '12345678', ''), 70001)).toMatch(/nombre del cliente/);
    expect(customerFromForm('NONE', '12345678', 'Ana')).toBeNull();
  });
});
