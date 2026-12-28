import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSION_IDS,
  PERMISSIONS,
  ROLES,
  activeOwnerCount,
  can,
  deactivateProblem,
  defaultPermissions,
  effectivePermissions,
  isPermissionId,
  permissionsByModule,
  userChangeProblem,
  withAlmacenPermissions,
  type PermissionId,
  type PermissionSubject,
  type Role,
} from './permissions';

function user(id: string, role: Role, permissions?: PermissionId[], active = true): PermissionSubject {
  return { id, role, permissions: permissions ?? defaultPermissions(role), active };
}

const dueño = user('o1', 'owner');
const admin = user('a1', 'admin');
const vendedor = user('v1', 'vendedor');
const equipo = [dueño, admin, vendedor];

describe('catálogo de permisos', () => {
  it('tiene los 19 permisos, sin repetidos, cada uno con etiqueta y explicación en español', () => {
    expect(PERMISSIONS).toHaveLength(19);
    expect(new Set(ALL_PERMISSION_IDS).size).toBe(19);
    // Bloque 167: los del Almacén van al final (mismo orden que permission_catalog() de la 0044).
    expect(ALL_PERMISSION_IDS.slice(-2)).toEqual(['ver_almacen', 'armar_pedidos']);
    for (const p of PERMISSIONS) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.help.length).toBeGreaterThan(10);
    }
  });

  it('agrupa por módulo sin perder ninguno', () => {
    const grupos = permissionsByModule();
    expect(grupos.map((g) => g.module)).toEqual([
      'caja', 'vitrina', 'almacen', 'cuentas', 'finanzas', 'reportes', 'negocio', 'equipo',
    ]);
    expect(grupos.flatMap((g) => g.permissions.map((p) => p.id)).sort()).toEqual([...ALL_PERMISSION_IDS].sort());
    expect(grupos.find((g) => g.module === 'almacen')!.permissions.map((p) => p.label)).toEqual(['Ver el almacén', 'Armar pedidos']);
  });

  it('bloque 167: quien ya veía el Almacén recibe sus casillas nuevas, una sola vez y en orden', () => {
    expect(withAlmacenPermissions(['vender', 'registrar_compras'])).toEqual(['vender', 'registrar_compras', 'ver_almacen', 'armar_pedidos']);
    expect(withAlmacenPermissions(['ajustar_stock'])).toEqual(['ajustar_stock', 'ver_almacen']);
    expect(withAlmacenPermissions(['cambiar_precios', 'ver_reportes'])).toEqual(['cambiar_precios', 'ver_reportes', 'ver_almacen']);
    expect(withAlmacenPermissions(['vender', 'consultar_precios', 'ver_historial'])).toEqual(['vender', 'consultar_precios', 'ver_historial']);
    expect(withAlmacenPermissions(['registrar_compras', 'armar_pedidos', 'ver_almacen'])).toEqual(['registrar_compras', 'ver_almacen', 'armar_pedidos']);
  });

  it('reconoce ids válidos', () => {
    expect(isPermissionId('vender')).toBe(true);
    expect(isPermissionId('volar')).toBe(false);
  });
});

describe('permisos por defecto', () => {
  it('owner y admin nacen con todos', () => {
    expect(defaultPermissions('owner')).toEqual([...ALL_PERMISSION_IDS]);
    expect(defaultPermissions('admin')).toEqual([...ALL_PERMISSION_IDS]);
  });

  it('el vendedor nace con vender, consultar precios y ver historial', () => {
    expect(defaultPermissions('vendedor')).toEqual(['vender', 'consultar_precios', 'ver_historial']);
  });

  it('devuelve una copia nueva cada vez', () => {
    const a = defaultPermissions('vendedor');
    a.push('respaldo');
    expect(defaultPermissions('vendedor')).toHaveLength(3);
  });

  it('hay tres roles', () => {
    expect(ROLES).toEqual(['owner', 'admin', 'vendedor']);
  });
});

describe('can', () => {
  it('el owner siempre puede, aunque su lista esté vacía', () => {
    const o = user('o', 'owner', []);
    for (const p of ALL_PERMISSION_IDS) expect(can(o, p)).toBe(true);
  });

  it('admin y vendedor solo pueden lo que tienen marcado', () => {
    expect(can(vendedor, 'vender')).toBe(true);
    expect(can(vendedor, 'anular_devolver')).toBe(false);
    const adminSinFinanzas = user('a', 'admin', ALL_PERMISSION_IDS.filter((p) => p !== 'ver_finanzas'));
    expect(can(adminSinFinanzas, 'ver_finanzas')).toBe(false);
    expect(can(adminSinFinanzas, 'ver_reportes')).toBe(true);
  });

  it('un vendedor con permiso extra lo puede usar', () => {
    expect(can(user('v', 'vendedor', ['vender', 'anular_devolver']), 'anular_devolver')).toBe(true);
  });

  it('nadie desactivado ni sin usuario puede nada', () => {
    expect(can(user('o', 'owner', [], false), 'vender')).toBe(false);
    expect(can(user('v', 'vendedor', undefined, false), 'vender')).toBe(false);
    expect(can(null, 'vender')).toBe(false);
    expect(can(undefined, 'vender')).toBe(false);
  });

  it('effectivePermissions sigue el orden del catálogo y quita repetidos', () => {
    expect(effectivePermissions(user('v', 'vendedor', ['ver_historial', 'vender', 'vender']))).toEqual([
      'vender', 'ver_historial',
    ]);
    expect(effectivePermissions(user('o', 'owner', []))).toEqual([...ALL_PERMISSION_IDS]);
  });
});

describe('regla: siempre queda un owner activo', () => {
  it('no se puede desactivar al único owner', () => {
    expect(deactivateProblem(dueño, equipo, 'o1')).toBe('Debe quedar al menos un dueño activo');
  });

  it('no se puede bajar de rol al único owner', () => {
    expect(userChangeProblem(dueño, equipo, { ...dueño, role: 'admin' })).toBe('Debe quedar al menos un dueño activo');
  });

  it('con dos owners sí se puede desactivar uno', () => {
    const otro = user('o2', 'owner');
    expect(deactivateProblem(dueño, [...equipo, otro], 'o2')).toBeNull();
    expect(deactivateProblem(dueño, [...equipo, otro], 'o1')).toBeNull();
  });

  it('un owner desactivado no cuenta', () => {
    const inactivo = user('o2', 'owner', [], false);
    expect(activeOwnerCount([dueño, inactivo])).toBe(1);
    expect(deactivateProblem(dueño, [dueño, inactivo], 'o1')).toBe('Debe quedar al menos un dueño activo');
  });

  it('desactivar a alguien que no existe avisa', () => {
    expect(deactivateProblem(dueño, equipo, 'x')).toBe('No existe ese usuario');
  });
});

describe('regla: solo un owner crea o cambia admins', () => {
  it('el owner crea un admin', () => {
    expect(userChangeProblem(dueño, equipo, user('a2', 'admin'))).toBeNull();
  });

  it('un admin con gestionar equipo no crea admins ni owners', () => {
    expect(userChangeProblem(admin, equipo, user('a2', 'admin'))).toBe(
      'Solo el dueño puede crear o cambiar administradores y dueños',
    );
    expect(userChangeProblem(admin, equipo, user('o2', 'owner'))).toBe(
      'Solo el dueño puede crear o cambiar administradores y dueños',
    );
  });

  it('un admin no cambia a otro admin, ni lo desactiva, ni sube a un vendedor a admin', () => {
    const otroAdmin = user('a2', 'admin');
    const lista = [...equipo, otroAdmin];
    expect(userChangeProblem(admin, lista, { ...otroAdmin, permissions: ['vender'] })).not.toBeNull();
    expect(deactivateProblem(admin, lista, 'a2')).not.toBeNull();
    expect(userChangeProblem(admin, lista, { ...vendedor, role: 'admin' })).not.toBeNull();
  });

  it('un admin con gestionar equipo sí maneja vendedores', () => {
    expect(userChangeProblem(admin, equipo, user('v2', 'vendedor'))).toBeNull();
    expect(userChangeProblem(admin, equipo, { ...vendedor, permissions: ['vender', 'descuentos'] })).toBeNull();
    expect(deactivateProblem(admin, equipo, 'v1')).toBeNull();
  });

  it('sin gestionar equipo no se toca el equipo', () => {
    const adminSinEquipo = user('a3', 'admin', ALL_PERMISSION_IDS.filter((p) => p !== 'gestionar_equipo'));
    expect(userChangeProblem(adminSinEquipo, equipo, user('v2', 'vendedor'))).toBe(
      'No tienes permiso para gestionar el equipo',
    );
    expect(userChangeProblem(vendedor, equipo, user('v2', 'vendedor'))).toBe('No tienes permiso para gestionar el equipo');
  });

  it('un actor desactivado no puede nada, aunque sea owner', () => {
    const owner2 = user('o2', 'owner', [], false);
    expect(userChangeProblem(owner2, equipo, user('v2', 'vendedor'))).toBe('No tienes permiso para gestionar el equipo');
  });
});

describe('regla: nadie da permisos que no tiene', () => {
  const adminLimitado = user('a4', 'admin', ['gestionar_equipo', 'vender', 'consultar_precios', 'ver_historial']);
  const lista = [...equipo, adminLimitado];

  it('un admin no da a un vendedor un permiso que él no tiene', () => {
    expect(userChangeProblem(adminLimitado, lista, user('v2', 'vendedor', ['vender', 'ver_finanzas', 'respaldo']))).toBe(
      'No puedes dar permisos que no tienes: Ver finanzas, Respaldo y restauración',
    );
  });

  it('sí da los que tiene', () => {
    expect(userChangeProblem(adminLimitado, lista, user('v2', 'vendedor', ['vender', 'gestionar_equipo']))).toBeNull();
  });

  it('puede editar a un vendedor que ya tenía un permiso que él no tiene, sin dárselo de nuevo', () => {
    const vendedorConFinanzas = user('v3', 'vendedor', ['vender', 'ver_finanzas']);
    const l = [...lista, vendedorConFinanzas];
    expect(userChangeProblem(adminLimitado, l, { ...vendedorConFinanzas, permissions: ['ver_finanzas'] })).toBeNull();
    expect(deactivateProblem(adminLimitado, l, 'v3')).toBeNull();
  });

  it('no se puede dar a sí mismo un permiso que no tiene', () => {
    // Su rol es admin, así que ya lo frena la regla de admins; igual nunca se acepta.
    expect(userChangeProblem(adminLimitado, lista, { ...adminLimitado, permissions: [...adminLimitado.permissions, 'respaldo'] })).not.toBeNull();
    const vendedorEquipo = user('v4', 'vendedor', ['vender', 'gestionar_equipo']);
    expect(
      userChangeProblem(vendedorEquipo, [...equipo, vendedorEquipo], { ...vendedorEquipo, permissions: ['vender', 'gestionar_equipo', 'descuentos'] }),
    ).toBe('No puedes dar permisos que no tienes: Dar descuentos');
  });

  it('el owner da cualquier permiso', () => {
    expect(userChangeProblem(dueño, equipo, user('v2', 'vendedor', [...ALL_PERMISSION_IDS]))).toBeNull();
  });

  it('rechaza permisos desconocidos', () => {
    expect(userChangeProblem(dueño, equipo, user('v2', 'vendedor', ['volar' as PermissionId]))).toBe(
      'Permiso desconocido: volar',
    );
  });
});
