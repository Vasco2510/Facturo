import { describe, expect, it } from 'vitest';
import { canAny, canEnterAdminSections, productsAccess, visibleAdminSections, visibleAppTabs, visibleInventoryModes } from './access';
import { canEnterAdmin } from './login';
import { defaultPermissions, type PermissionId, type Role } from './permissions';
import type { User } from './users';

function user(role: Role, permissions: PermissionId[] = defaultPermissions(role), active = true): User {
  return { id: role, name: role, role, permissions, pinHash: null, active, createdAt: '2026-01-01T00:00:00Z' };
}

const ids = <T extends { id: string }>(xs: T[]) => xs.map((x) => x.id);

describe('pestañas de la cabecera', () => {
  it('un vendedor por defecto ve Caja, Historial y Cierre (su turno)', () => {
    expect(ids(visibleAppTabs(user('vendedor')))).toEqual(['caja', 'historial', 'cierre']);
  });

  it('sin «ver historial» no hay Historial; solo consultar precios deja la Caja', () => {
    expect(ids(visibleAppTabs(user('vendedor', ['vender'])))).toEqual(['caja', 'cierre']);
    expect(ids(visibleAppTabs(user('vendedor', ['consultar_precios'])))).toEqual(['caja']);
    expect(ids(visibleAppTabs(user('vendedor', ['ver_movimiento_dia'])))).toEqual(['cierre']);
  });

  it('nadie sin sesión o desactivado ve nada', () => {
    expect(visibleAppTabs(null)).toEqual([]);
    expect(visibleAppTabs(user('admin', defaultPermissions('admin'), false))).toEqual([]);
  });
});

describe('secciones de Admin', () => {
  it('el dueño y un administrador por defecto ven todas', () => {
    const all = ['productos', 'inventario', 'promociones', 'reportes', 'clientes', 'etiquetas', 'actividad', 'configuracion', 'respaldo', 'equipo', 'pin'];
    expect(ids(visibleAdminSections(user('owner', [])))).toEqual(all);
    expect(ids(visibleAdminSections(user('admin')))).toEqual(all);
  });

  it('un vendedor por defecto no entra a Admin', () => {
    expect(ids(visibleAdminSections(user('vendedor')))).toEqual(['pin']);
    expect(canEnterAdminSections(user('vendedor'))).toBe(false);
    expect(canEnterAdmin(user('vendedor'))).toBe(false);
  });

  it('cada permiso abre solo sus secciones', () => {
    expect(ids(visibleAdminSections(user('vendedor', ['ver_reportes'])))).toEqual(['reportes', 'actividad', 'pin']);
    expect(ids(visibleAdminSections(user('vendedor', ['configuracion'])))).toEqual(['configuracion', 'pin']);
    expect(ids(visibleAdminSections(user('vendedor', ['respaldo'])))).toEqual(['respaldo', 'pin']);
    expect(ids(visibleAdminSections(user('vendedor', ['ajustar_stock'])))).toEqual(['inventario', 'pin']);
    expect(ids(visibleAdminSections(user('vendedor', ['cambiar_precios'])))).toEqual(['productos', 'promociones', 'etiquetas', 'pin']);
    expect(ids(visibleAdminSections(user('admin', defaultPermissions('admin').filter((p) => p !== 'gestionar_equipo'))))).not.toContain('equipo');
    expect(canEnterAdmin(user('vendedor', ['vender', 'ver_reportes']))).toBe(true);
  });
});

describe('Admin › Inventario', () => {
  it('compras y ajustes se reparten por permiso', () => {
    expect(ids(visibleInventoryModes(user('vendedor', ['ajustar_stock'])))).toEqual(['conteo', 'categoria', 'mermas', 'reponer', 'vencimientos']);
    expect(ids(visibleInventoryModes(user('vendedor', ['registrar_compras'])))).toEqual(['recepcion', 'devolucion', 'reponer', 'compras', 'proveedores']);
    expect(visibleInventoryModes(user('admin'))).toHaveLength(9);
  });
});

describe('Admin › Productos', () => {
  it('editar, precios, stock, importar e ingresos van por separado', () => {
    expect(productsAccess(user('owner', []))).toEqual({ edit: true, prices: true, stock: true, importBatch: true, receive: true });
    expect(productsAccess(user('vendedor', ['productos']))).toEqual({ edit: true, prices: false, stock: false, importBatch: false, receive: false });
    expect(productsAccess(user('vendedor', ['cambiar_precios', 'importar_lote']))).toEqual({ edit: false, prices: true, stock: false, importBatch: true, receive: false });
    expect(productsAccess(null)).toEqual({ edit: false, prices: false, stock: false, importBatch: false, receive: false });
  });
});

describe('canAny', () => {
  it('lista vacía = cualquiera activo', () => {
    expect(canAny(user('vendedor', []), [])).toBe(true);
    expect(canAny(null, [])).toBe(false);
    expect(canAny(user('vendedor', ['vender']), ['ver_reportes', 'vender'])).toBe(true);
  });
});
