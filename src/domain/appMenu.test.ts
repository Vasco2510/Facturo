import { describe, expect, it } from 'vitest';
import { lockLabel, whoLine } from './appMenu';

describe('franja superior (bloque 233)', () => {
  it('una sola línea: nombre – rol', () => {
    expect(whoLine({ name: ' Rosa ', role: 'vendedor' })).toBe('Rosa – Vendedor');
    expect(whoLine({ name: 'Dueño', role: 'owner' })).toBe('Dueño'); // bloque 248: no se repite
    expect(whoLine({ name: 'dueño ', role: 'owner' })).toBe('dueño');
    expect(whoLine({ name: 'V45C0', role: 'owner' })).toBe('V45C0 – Dueño');
    expect(whoLine({ name: 'Ana', role: 'admin' })).toBe('Ana – Administrador');
  });

  it('en la nube se bloquea; en el equipo se cambia de usuario', () => {
    expect(lockLabel(true)).toBe('Bloquear');
    expect(lockLabel(false)).toBe('Cambiar de usuario');
  });
});
