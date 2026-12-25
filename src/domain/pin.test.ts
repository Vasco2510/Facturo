import { describe, expect, it } from 'vitest';
import { hashPin, isLoginPinFormat, isValidPinFormat, needsPinUpgrade, newPinProblem, pinInput, pinProblem, verifyPin } from './pin';

describe('PIN de admin', () => {
  it('PIN nuevo: 6 números (bloque 246); para entrar sirven también los de antes', () => {
    expect(isValidPinFormat('123456')).toBe(true);
    expect(isValidPinFormat('1234')).toBe(false);
    expect(isValidPinFormat('1234567')).toBe(false);
    expect(isValidPinFormat('12a456')).toBe(false);
    expect(isLoginPinFormat('1234')).toBe(true);
    expect(isLoginPinFormat('123456')).toBe(true);
    expect(isLoginPinFormat('123')).toBe(false);
    expect(needsPinUpgrade('1234')).toBe(true);
    expect(needsPinUpgrade('123456')).toBe(false);
  });
  it('la casilla solo deja números, hasta 6', () => {
    expect(pinInput('12 34-56')).toBe('123456');
    expect(pinInput('1234567')).toBe('123456');
    expect(pinInput('abc')).toBe('');
  });
  it('hash estable y distinto por PIN', async () => {
    expect(await hashPin('1234')).toBe(await hashPin('1234'));
    expect(await hashPin('1234')).not.toBe(await hashPin('4321'));
    expect(await hashPin('1234')).toMatch(/^[0-9a-f]{64}$/);
  });
  it('acepta 0000 solo mientras no se haya cambiado', async () => {
    expect(await verifyPin('0000', null)).toBe(true);
    expect(await verifyPin('1111', null)).toBe(false);
    const h = await hashPin('2580');
    expect(await verifyPin('2580', h)).toBe(true);
    expect(await verifyPin('0000', h)).toBe(false);
  });
  it('reglas del PIN nuevo', () => {
    expect(newPinProblem('000000', '000000')).toMatch(/mismo número/);
    expect(newPinProblem('123456', '123457')).toMatch(/coinciden/);
    expect(newPinProblem('2580', '2580')).toBe('El PIN debe tener 6 dígitos (solo números)');
    expect(newPinProblem('258013', '258013')).toBeNull();
    expect(pinProblem('777777')).toBe('Elige un PIN que no sea el mismo número seis veces'); // = pos_pin_problem
  });
});
