import { describe, expect, it } from 'vitest';
import {
  CAMERA_INTENT_KEY,
  DEFAULT_SECOND_ACTION,
  MAX_HOME_TILES,
  greetingFor,
  homeSummary,
  homeTiles,
  leaveCameraIntent,
  readSecondAction,
  scanButton,
  secondButton,
  takeCameraIntent,
  writeSecondAction,
} from './home';
import { defaultPermissions, type PermissionId, type Role } from './permissions';
import type { User } from './users';
import type { KeyValueStore } from './cartStorage';
import type { Sale } from './types';

function user(role: Role, permissions: PermissionId[] = defaultPermissions(role), active = true): User {
  return { id: role, name: role, role, permissions, pinHash: null, active, createdAt: '2026-01-01T00:00:00Z' };
}
function memory(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('accesos rápidos de Inicio', () => {
  it('el dueño ve los primeros accesos (como mucho MAX_HOME_TILES) y al final «Ver todo»', () => {
    const tiles = homeTiles(user('owner', []));
    expect(tiles.length).toBe(MAX_HOME_TILES + 1);
    expect(ids(tiles)).toEqual(['vender', 'consultar', 'productos', 'registrar', 'comprobantes', 'movimiento', 'reportes', 'todo']);
  });

  it('cada acceso sigue los permisos: quien solo consulta precios no ve Vender ni el resto', () => {
    expect(ids(homeTiles(user('vendedor', ['consultar_precios'])))).toEqual(['vender', 'consultar', 'todo']);
    const v = homeTiles(user('vendedor', ['productos']));
    expect(ids(v)).toEqual(['productos', 'registrar', 'todo']);
    expect(v.at(-1)).toMatchObject({ module: 'vitrina', section: 'productos' });
  });

  it('sin permisos o inactivo: ningún acceso', () => {
    expect(homeTiles(user('vendedor', []))).toEqual([]);
    expect(homeTiles(user('admin', defaultPermissions('admin'), false))).toEqual([]);
    expect(homeTiles(null)).toEqual([]);
  });

  it('«Consultar precio» entra a Caja con la cámara en modo consulta', () => {
    expect(homeTiles(user('owner', [])).find((t) => t.id === 'consultar')).toMatchObject({ module: 'caja', camera: 'consultar' });
  });
});

describe('botones grandes', () => {
  it('Escanear vende si puede vender; si solo consulta, abre en consulta; sin Caja, no hay botón', () => {
    expect(scanButton(user('owner', []), true)?.camera).toBe('vender');
    expect(scanButton(user('vendedor', ['consultar_precios']), false)?.camera).toBe('consultar');
    expect(scanButton(user('vendedor', ['productos']), false)).toBeNull();
  });

  it('el segundo botón es Vender de fábrica y guarda la elección del equipo; un valor raro vuelve a la de fábrica', () => {
    const s = memory();
    expect(readSecondAction(s)).toBe(DEFAULT_SECOND_ACTION);
    writeSecondAction(s, 'registrar');
    expect(readSecondAction(s)).toBe('registrar');
    s.data.set('pos-app/home-second', 'otro');
    expect(readSecondAction(s)).toBe('vender');
  });

  it('si no puede abrir la pantalla elegida, el segundo botón cae en Vender; si tampoco, no hay', () => {
    expect(secondButton(user('owner', []), 'registrar')).toMatchObject({ module: 'vitrina', section: 'registrar', label: 'Registrar producto' });
    expect(secondButton(user('vendedor', ['vender']), 'registrar')?.id).toBe('vender');
    expect(secondButton(user('vendedor', ['productos']), 'consultar')).toBeNull();
    expect(secondButton(user('vendedor', ['consultar_precios']), 'consultar')).toMatchObject({ camera: 'consultar' });
  });
});

describe('aviso para abrir la cámara', () => {
  it('se lee una sola vez y solo con valores conocidos', () => {
    const s = memory();
    expect(takeCameraIntent(s)).toBeNull();
    leaveCameraIntent(s, 'consultar');
    expect(takeCameraIntent(s)).toBe('consultar');
    expect(takeCameraIntent(s)).toBeNull();
    s.data.set(CAMERA_INTENT_KEY, 'raro');
    expect(takeCameraIntent(s)).toBeNull();
    expect(s.data.has(CAMERA_INTENT_KEY)).toBe(false);
  });
});

describe('resumen y saludo', () => {
  const sale = (createdAt: string, totalCents: number, status: Sale['status'] = 'completed') => ({ createdAt, totalCents, status }) as Sale;
  it('cuenta las ventas de hoy sin las anuladas', () => {
    const dayOf = (iso: string) => iso.slice(0, 10);
    const sales = [sale('2026-12-23T10:00:00Z', 1050), sale('2026-12-23T11:00:00Z', 500, 'voided'), sale('2026-12-22T23:00:00Z', 900), sale('2026-12-23T12:00:00Z', 250)];
    expect(homeSummary(sales, '2026-12-23', dayOf)).toEqual({ salesCount: 2, salesCents: 1300 });
    expect(homeSummary([], '2026-12-23', dayOf)).toEqual({ salesCount: 0, salesCents: 0 });
  });

  it('saluda según la hora', () => {
    expect([4, 5, 11, 12, 18, 19, 23].map(greetingFor)).toEqual(['Buenas noches', 'Buenos días', 'Buenos días', 'Buenas tardes', 'Buenas tardes', 'Buenas noches', 'Buenas noches']);
  });
});
