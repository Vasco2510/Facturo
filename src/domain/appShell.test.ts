import { describe, expect, it } from 'vitest';
import { visibleModules } from './access';
import { bottomNavItems, showBottomNav } from './appShell';
import { defaultPermissions } from './permissions';
import type { User } from './users';

const owner: User = { id: 'u1', name: 'Dueño', role: 'owner', permissions: defaultPermissions('owner'), pinHash: null, active: true, createdAt: '2026-01-01T00:00:00Z' };

describe('bloque 256: barra inferior del celular', () => {
  const modules = visibleModules(owner);

  it('muestra los 4 primeros módulos y avisa que hay más', () => {
    const nav = bottomNavItems(modules);
    expect(nav.items.map((m) => m.id)).toEqual(['caja', 'vitrina', 'almacen', 'cuentas']);
    expect(nav.overflow).toBe(true);
  });

  it('el módulo abierto siempre tiene su botón', () => {
    const nav = bottomNavItems(modules, 'finanzas');
    expect(nav.items.map((m) => m.id)).toEqual(['caja', 'vitrina', 'almacen', 'finanzas']);
    expect(bottomNavItems(modules, 'vitrina').items.map((m) => m.id)).toEqual(['caja', 'vitrina', 'almacen', 'cuentas']);
  });

  it('con pocos módulos no hay desborde', () => {
    const nav = bottomNavItems(modules.slice(0, 2), 'inicio');
    expect(nav.items).toHaveLength(2);
    expect(nav.overflow).toBe(false);
  });

  it('se oculta en Caja, Registrar y al cambiar el PIN; se ve en el resto', () => {
    expect(showBottomNav({ kind: 'pantalla', section: 'vender' })).toBe(false);
    expect(showBottomNav({ kind: 'pantalla', section: 'registrar' })).toBe(false);
    expect(showBottomNav({ kind: 'pin' })).toBe(false);
    expect(showBottomNav({ kind: 'inicio' })).toBe(true);
    expect(showBottomNav({ kind: 'pantalla', section: 'productos' })).toBe(true);
  });
});
