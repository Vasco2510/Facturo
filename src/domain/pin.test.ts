import { describe, expect, it } from 'vitest';
import { hashPin, isValidPinFormat, newPinProblem, verifyPin } from './pin';

describe('PIN de admin', () => {
  it('valida el formato', () => {
    expect(isValidPinFormat('1234')).toBe(true);
    expect(isValidPinFormat('123456')).toBe(true);
    expect(isValidPinFormat('123')).toBe(false);
    expect(isValidPinFormat('12a4')).toBe(false);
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
    expect(newPinProblem('0000', '0000')).toMatch(/distinto/);
    expect(newPinProblem('1234', '1235')).toMatch(/coinciden/);
    expect(newPinProblem('12', '12')).toMatch(/dígitos/);
    expect(newPinProblem('2580', '2580')).toBeNull();
  });
});
