import { describe, expect, it } from 'vitest';
import { APP_MODULES, canAny, moduleOf, productsAccess, resolveNav, visibleInventoryModes, visibleModules } from './access';
import { defaultPermissions, type PermissionId, type Role } from './permissions';
import type { User } from './users';

function user(role: Role, permissions: PermissionId[] = defaultPermissions(role), active = true): User {
  return { id: role, name: role, role, permissions, pinHash: null, active, createdAt: '2026-01-01T00:00:00Z' };
}

const ids = <T extends { id: string }>(xs: T[]) => xs.map((x) => x.id);

describe('módulos de la cabecera', () => {
  const all = {
    caja: ['vender'],
    vitrina: ['productos', 'registrar', 'promociones', 'estrategia', 'etiquetas', 'porciones', 'importar', 'plantilla', 'cargar', 'catalogo', 'ordenar', 'registros', 'mercado', 'apariencia'],
    almacen: ['resumen', 'pedidos', 'inventario', 'estadisticas', 'semana', 'ofertas'],
    cuentas: ['movimiento', 'historial', 'cierre', 'turnos', 'comprobantes', 'porpagar', 'clientes'],
    finanzas: ['reportes', 'analisis', 'contador', 'libro'],
    equipo: ['usuarios', 'actividad', 'configuracion', 'respaldo'],
  };
  const tree = (u: User | null) => Object.fromEntries(visibleModules(u).map((m) => [m.id, ids(m.sections)]));

  it('el dueño (aun sin permisos guardados) y un administrador por defecto ven los seis módulos completos', () => {
    expect(tree(user('owner', []))).toEqual(all);
    expect(tree(user('admin'))).toEqual(all);
    expect(ids(visibleModules(user('admin')))).toEqual(['caja', 'vitrina', 'almacen', 'cuentas', 'finanzas', 'equipo']);
  });

  it('un vendedor por defecto ve la Caja y en Cuentas su historial y su turno', () => {
    expect(tree(user('vendedor'))).toEqual({ caja: ['vender'], cuentas: ['historial', 'cierre'] });
  });

  it('sin «ver historial» no hay Historial; solo consultar precios deja la Caja', () => {
    expect(tree(user('vendedor', ['vender']))).toEqual({ caja: ['vender'], cuentas: ['cierre'] });
    expect(tree(user('vendedor', ['consultar_precios']))).toEqual({ caja: ['vender'] });
    expect(tree(user('vendedor', ['ver_movimiento_dia']))).toEqual({ cuentas: ['movimiento', 'cierre', 'clientes'] });
  });

  it('cada permiso abre solo sus pantallas; un módulo sin pantallas no aparece', () => {
    expect(tree(user('vendedor', ['ver_reportes']))).toEqual({ vitrina: ['registros', 'mercado'], almacen: ['estadisticas'], cuentas: ['turnos'], finanzas: ['reportes', 'analisis', 'contador'], equipo: ['actividad'] });
    expect(tree(user('vendedor', ['configuracion']))).toEqual({ vitrina: ['apariencia'], equipo: ['configuracion'] });
    expect(tree(user('vendedor', ['respaldo']))).toEqual({ equipo: ['respaldo'] });
    expect(tree(user('vendedor', ['ajustar_stock']))).toEqual({ almacen: ['inventario'] });
    expect(tree(user('vendedor', ['registrar_compras']))).toEqual({ almacen: ['pedidos', 'inventario', 'ofertas'], cuentas: ['comprobantes', 'porpagar'] });
    expect(tree(user('vendedor', ['ver_almacen']))).toEqual({ almacen: ['resumen'] });
    expect(tree(user('vendedor', ['armar_pedidos']))).toEqual({ almacen: ['semana'] });
    expect(tree(user('vendedor', ['cambiar_precios']))).toEqual({ vitrina: ['productos', 'promociones', 'estrategia', 'etiquetas', 'porciones', 'mercado'], almacen: ['ofertas'] });
    expect(tree(user('vendedor', ['importar_lote']))).toEqual({ vitrina: ['importar'] });
    // Bloque 183: Registrar pide lo mismo que crear productos.
    expect(tree(user('vendedor', ['productos']))).toEqual({ vitrina: ['productos', 'registrar', 'etiquetas', 'porciones', 'plantilla', 'cargar', 'catalogo', 'ordenar'] });
    expect(tree(user('vendedor', ['ver_finanzas']))).toEqual({ cuentas: ['porpagar', 'clientes'], finanzas: ['contador', 'libro'] });
    expect(tree(user('vendedor', ['registrar_finanzas']))).toEqual({ cuentas: ['porpagar'], finanzas: ['libro'] }); // bloque 131: Ingresos y gastos
    expect(tree(user('vendedor', ['gestionar_equipo']))).toEqual({ equipo: ['usuarios'] });
    expect(tree(user('admin', defaultPermissions('admin').filter((p) => p !== 'gestionar_equipo'))).equipo).not.toContain('usuarios');
  });

  it('nadie sin sesión o desactivado ve nada', () => {
    expect(visibleModules(null)).toEqual([]);
    expect(visibleModules(user('admin', defaultPermissions('admin'), false))).toEqual([]);
  });

  it('cada pantalla está en un solo módulo', () => {
    const seen = APP_MODULES.flatMap((m) => m.sections.map((s) => s.id));
    expect(new Set(seen).size).toBe(seen.length);
    expect(moduleOf('configuracion')).toBe('equipo');
    expect(moduleOf('respaldo')).toBe('equipo');
    expect(moduleOf('historial')).toBe('cuentas');
    expect(moduleOf('contador')).toBe('finanzas');
    expect(moduleOf('importar')).toBe('vitrina');
    expect(moduleOf('apariencia')).toBe('vitrina');
  });
});

describe('qué se muestra (resolveNav)', () => {
  it('lo pedido si le corresponde', () => {
    const r = resolveNav(user('admin'), 'equipo', 'respaldo');
    expect(r?.module.id).toBe('equipo');
    expect(r?.section).toBe('respaldo');
  });

  it('sin pantalla pedida, la primera del módulo', () => {
    expect(resolveNav(user('admin'), 'finanzas')?.section).toBe('reportes');
    // Bloque 122: Cuentas empieza en el Movimiento del día para quien lo puede ver.
    expect(resolveNav(user('admin'), 'cuentas')?.section).toBe('movimiento');
    expect(moduleOf('movimiento')).toBe('cuentas');
  });

  it('si le quitaron el permiso, la primera pantalla del módulo o el primer módulo que tenga', () => {
    expect(resolveNav(user('vendedor'), 'cuentas', 'turnos')?.section).toBe('historial');
    const r = resolveNav(user('vendedor'), 'equipo', 'respaldo');
    expect(r?.module.id).toBe('caja');
    expect(r?.section).toBe('vender');
  });

  it('una pantalla que cambió de módulo se sigue abriendo (bloque 160: Inventario pasó a Almacén)', () => {
    const r = resolveNav(user('admin'), 'cuentas', 'inventario');
    expect(r?.module.id).toBe('almacen');
    expect(r?.section).toBe('inventario');
    expect(moduleOf('inventario')).toBe('almacen');
    // Sin permiso para esa pantalla, sigue la regla de siempre.
    expect(resolveNav(user('vendedor'), 'cuentas', 'inventario')?.section).toBe('historial');
  });

  it('sin ningún módulo, nada', () => {
    expect(resolveNav(user('vendedor', []), 'caja')).toBeNull();
  });
});

describe('Almacén › Inventario', () => {
  it('compras y ajustes se reparten por permiso', () => {
    expect(ids(visibleInventoryModes(user('vendedor', ['ajustar_stock'])))).toEqual(['conteo', 'categoria', 'mermas', 'reponer', 'vencimientos']);
    expect(ids(visibleInventoryModes(user('vendedor', ['registrar_compras'])))).toEqual(['recepcion', 'devolucion', 'reponer', 'compras', 'proveedores']);
    expect(visibleInventoryModes(user('admin'))).toHaveLength(9);
  });
});

describe('Vitrina › Productos', () => {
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
