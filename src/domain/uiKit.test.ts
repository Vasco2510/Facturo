import { describe, expect, it } from 'vitest';
import { ariaSort, fieldIds, moneyText, nextSort, readMoney, sortRows, statusOf, typingMoney } from './uiKit';

describe('Field (bloque 202)', () => {
  it('enlaza error y ayuda en aria-describedby, el error primero', () => {
    expect(fieldIds('precio', { help: true, error: 'Monto inválido' })).toEqual({
      inputId: 'precio', helpId: 'precio-ayuda', errorId: 'precio-error', describedBy: 'precio-error precio-ayuda', invalid: true,
    });
    expect(fieldIds('precio', { help: true }).describedBy).toBe('precio-ayuda');
    expect(fieldIds('precio', { error: null })).toMatchObject({ describedBy: undefined, invalid: false });
  });
});

describe('MoneyInput (bloque 202)', () => {
  it('lee soles a céntimos con parsePEN', () => {
    expect(readMoney('12.5')).toEqual({ cents: 1250, error: null });
    expect(readMoney('12,50')).toEqual({ cents: 1250, error: null });
    expect(readMoney('S/ 3.10')).toEqual({ cents: 310, error: null });
    expect(readMoney('').cents).toBeNull();
    expect(readMoney('', { required: true }).error).toBe('Escribe un monto');
    expect(readMoney('12.345').error).toMatch(/inválido/);
    expect(readMoney('abc').error).toMatch(/inválido/);
  });
  it('mínimo y máximo', () => {
    expect(readMoney('0', { minCents: 10 }).error).toBe('Debe ser al menos S/ 0.10');
    expect(readMoney('2000', { maxCents: 100000 }).error).toBe('Debe ser como mucho S/ 1000.00');
  });
  it('texto de la casilla y lo que se deja escribir', () => {
    expect(moneyText(1250)).toBe('12.50');
    expect(moneyText(null)).toBe('');
    expect(typingMoney('S/ 1,234.5')).toBe('1234.5');
    expect(typingMoney('12,5')).toBe('12.5');
    expect(typingMoney('12a3')).toBe('123');
    expect(typingMoney('1.2.3')).toBe('12.3');
  });
});

describe('DataTable (bloque 202)', () => {
  const rows = [{ n: 'Ñandú', v: 3 }, { n: 'arroz', v: null }, { n: 'Azúcar', v: 10 }, { n: 'agua 10', v: 3 }, { n: 'agua 2', v: 1 }];
  it('ordena textos en español y números; vacíos al final; no toca la lista', () => {
    expect(sortRows(rows, (r) => r.n, 'asc').map((r) => r.n)).toEqual(['agua 2', 'agua 10', 'arroz', 'Azúcar', 'Ñandú']);
    expect(sortRows(rows, (r) => r.v, 'desc').map((r) => r.v)).toEqual([10, 3, 3, 1, null]);
    expect(sortRows(rows, (r) => r.v, 'asc').map((r) => r.n)).toEqual(['agua 2', 'Ñandú', 'agua 10', 'Azúcar', 'arroz']);
    expect(rows[0].n).toBe('Ñandú');
  });
  it('alterna el orden y dice aria-sort', () => {
    const a = nextSort(null, 'n');
    expect(a).toEqual({ key: 'n', dir: 'asc' });
    expect(nextSort(a, 'n')).toEqual({ key: 'n', dir: 'desc' });
    expect(nextSort(a, 'v')).toEqual({ key: 'v', dir: 'asc' });
    expect(ariaSort(a, 'n')).toBe('ascending');
    expect(ariaSort(a, 'v')).toBe('none');
  });
});

describe('StatusBadge (bloque 202)', () => {
  it('tono y texto; lo desconocido sale neutro', () => {
    expect(statusOf('anulado')).toEqual({ tone: 'error', label: 'Anulado' });
    expect(statusOf('por_vencer').tone).toBe('aviso');
    expect(statusOf('en_camino')).toEqual({ tone: 'neutro', label: 'En camino' });
  });
});
