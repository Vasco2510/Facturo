import { describe, expect, it } from 'vitest';
import { hashPin } from './pin';
import { ALL_PERMISSION_IDS, MODULE_LABELS, type PermissionId, type Role } from './permissions';
import {
  assignableRoles,
  canDeactivate,
  canManageTeam,
  canManageUser,
  changeDraftRole,
  draftFromUser,
  newDraft,
  permissionGroups,
  rolePermissionsFor,
  teamDraftProblem,
  teamRows,
  togglePermission,
} from './team';
import type { User } from './users';
import { LocalRepository, MemoryStore } from '../data/localRepository';

const user = (id: string, role: Role, permissions: PermissionId[], extra: Partial<User> = {}): User => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  role,
  permissions,
  pinHash: null,
  active: true,
  createdAt: '2026-12-16T00:00:00.000Z',
  ...extra,
});

const owner = user('dueno', 'owner', [...ALL_PERMISSION_IDS]);
// Admin que gestiona el equipo pero no tiene respaldo ni configuración.
const admin = user('admin', 'admin', ALL_PERMISSION_IDS.filter((p) => p !== 'respaldo' && p !== 'configuracion'));
const adminSinEquipo = user('otro', 'admin', ['ver_reportes']);
const vendedor = user('rosa', 'vendedor', ['vender', 'consultar_precios', 'ver_historial']);
// Vendedor al que el dueño le dio «gestionar el equipo».
const encargado = user('beto', 'vendedor', ['vender', 'consultar_precios', 'ver_historial', 'gestionar_equipo']);
const team = [owner, admin, adminSinEquipo, vendedor, encargado];

const boxes = (actor: User, before: User | null, draft: { role: Role; permissions: PermissionId[] }) =>
  Object.fromEntries(permissionGroups(actor, before, draft).flatMap((g) => g.boxes.map((b) => [b.permission.id, b])));

describe('Pantalla Equipo: quién maneja a quién (bloque 108)', () => {
  it('el dueño maneja a todos y elige cualquier rol', () => {
    expect(canManageTeam(owner)).toBe(true);
    expect(team.every((u) => canManageUser(owner, u))).toBe(true);
    expect(assignableRoles(owner)).toEqual(['owner', 'admin', 'vendedor']);
  });

  it('un admin con «gestionar el equipo» solo maneja vendedores', () => {
    expect(canManageTeam(admin)).toBe(true);
    expect(assignableRoles(admin)).toEqual(['vendedor']);
    expect(canManageUser(admin, vendedor)).toBe(true);
    expect(canManageUser(admin, encargado)).toBe(true);
    expect(canManageUser(admin, owner)).toBe(false);
    expect(canManageUser(admin, adminSinEquipo)).toBe(false);
    expect(canManageUser(admin, admin)).toBe(false);
  });

  it('sin «gestionar el equipo» no maneja a nadie, aunque sea admin', () => {
    for (const actor of [adminSinEquipo, vendedor]) {
      expect(canManageTeam(actor)).toBe(false);
      expect(assignableRoles(actor)).toEqual([]);
      expect(team.some((u) => canManageUser(actor, u))).toBe(false);
    }
    expect(canManageTeam(null)).toBe(false);
    expect(canManageTeam({ ...owner, active: false })).toBe(false);
  });

  it('un vendedor con «gestionar el equipo» maneja vendedores', () => {
    expect(assignableRoles(encargado)).toEqual(['vendedor']);
    expect(canManageUser(encargado, vendedor)).toBe(true);
    expect(canManageUser(encargado, admin)).toBe(false);
  });
});

describe('Pantalla Equipo: qué casillas puede tocar cada rol', () => {
  it('las casillas van agrupadas por módulo y cada una trae su explicación', () => {
    const groups = permissionGroups(owner, null, newDraft(owner));
    expect(groups.map((g) => g.label)).toEqual(Object.values(MODULE_LABELS));
    expect(groups.flatMap((g) => g.boxes.map((b) => b.permission.id)).sort()).toEqual([...ALL_PERMISSION_IDS].sort());
    expect(groups.flatMap((g) => g.boxes).every((b) => b.permission.help.length > 10)).toBe(true);
    expect(groups.find((g) => g.module === 'caja')!.checkedCount).toBe(3);
  });

  it('el dueño puede tocar todas las casillas de un vendedor o un admin', () => {
    for (const role of ['vendedor', 'admin'] as const) {
      const b = boxes(owner, null, { role, permissions: [] });
      expect(Object.values(b).every((x) => !x.disabled && x.note == null)).toBe(true);
    }
  });

  it('las casillas de un dueño se ven todas marcadas y bloqueadas', () => {
    const b = boxes(owner, null, { role: 'owner', permissions: [] });
    expect(Object.values(b).every((x) => x.checked && x.disabled)).toBe(true);
    expect(b.vender.note).toMatch(/siempre tiene todos/);
  });

  it('el admin no puede marcar permisos que él no tiene', () => {
    const b = boxes(admin, null, newDraft(admin));
    expect(b.respaldo).toMatchObject({ checked: false, disabled: true });
    expect(b.respaldo.note).toMatch(/no tienes/);
    expect(b.configuracion.disabled).toBe(true);
    expect(b.descuentos).toMatchObject({ checked: false, disabled: false, note: null });
    expect(b.gestionar_equipo.disabled).toBe(false);
  });

  it('si el vendedor ya tenía un permiso que el admin no tiene, el admin puede quitarlo (avisando) pero no devolverlo', () => {
    const conRespaldo = user('lu', 'vendedor', ['vender', 'respaldo']);
    const marcado = boxes(admin, conRespaldo, { role: 'vendedor', permissions: ['vender', 'respaldo'] });
    expect(marcado.respaldo).toMatchObject({ checked: true, disabled: false });
    expect(marcado.respaldo.note).toMatch(/no podrás devolverlo/);
    // Desmarcado en el formulario sigue habilitado: lo tenía al empezar, así que volver a marcarlo no da nada nuevo.
    expect(boxes(admin, conRespaldo, { role: 'vendedor', permissions: ['vender'] }).respaldo.disabled).toBe(false);
    // Ya guardado sin respaldo, el admin no puede volver a darlo.
    const sinRespaldo = { ...conRespaldo, permissions: ['vender'] as PermissionId[] };
    expect(boxes(admin, sinRespaldo, { role: 'vendedor', permissions: ['vender'] }).respaldo.disabled).toBe(true);
  });

  it('un vendedor encargado solo puede marcar sus propios permisos', () => {
    const b = boxes(encargado, null, newDraft(encargado));
    const enabled = Object.values(b).filter((x) => !x.disabled).map((x) => x.permission.id);
    expect(enabled).toEqual(['vender', 'consultar_precios', 'ver_historial', 'gestionar_equipo']);
  });

  it('marcar y desmarcar deja los permisos en el orden del catálogo', () => {
    expect(togglePermission(['ver_historial', 'vender'], 'descuentos', true)).toEqual(['vender', 'ver_historial', 'descuentos']);
    expect(togglePermission(['vender', 'descuentos'], 'descuentos', false)).toEqual(['vender']);
    expect(togglePermission(['vender'], 'vender', true)).toEqual(['vender']);
  });
});

describe('Pantalla Equipo: volver a los permisos del rol', () => {
  it('el dueño recibe los del rol completos', () => {
    expect(rolePermissionsFor(owner, null, 'vendedor')).toEqual({ permissions: ['vender', 'consultar_precios', 'ver_historial'], skipped: [] });
    expect(rolePermissionsFor(owner, null, 'admin').permissions).toEqual(ALL_PERMISSION_IDS);
  });

  it('sin los que el actor no puede dar, y los avisa', () => {
    const sinHistorial = user('x', 'vendedor', ['vender', 'consultar_precios', 'gestionar_equipo']);
    expect(rolePermissionsFor(sinHistorial, null, 'vendedor')).toEqual({ permissions: ['vender', 'consultar_precios'], skipped: ['ver_historial'] });
    // Si el usuario editado ya lo tenía, se conserva.
    expect(rolePermissionsFor(sinHistorial, vendedor, 'vendedor').skipped).toEqual([]);
  });

  it('cambiar el rol en el formulario pone los permisos del rol nuevo', () => {
    const d = draftFromUser(vendedor);
    const asAdmin = changeDraftRole(owner, vendedor, { ...d, permissions: ['vender'] }, 'admin');
    expect(asAdmin).toMatchObject({ role: 'admin', name: 'Rosa' });
    expect(asAdmin.permissions).toEqual(ALL_PERMISSION_IDS);
    expect(changeDraftRole(owner, vendedor, asAdmin, 'vendedor').permissions).toEqual(['vender', 'consultar_precios', 'ver_historial']);
  });

  it('el formulario de un dueño trae todos sus permisos', () => {
    expect(draftFromUser({ ...owner, permissions: [] }).permissions).toEqual(ALL_PERMISSION_IDS);
  });
});

describe('Pantalla Equipo: revisar antes de guardar', () => {
  it('nombre, PIN opcional y reglas', () => {
    const d = { ...newDraft(owner), name: 'Caro' };
    expect(teamDraftProblem(owner, team, d)).toBeNull();
    expect(teamDraftProblem(owner, team, { ...d, name: 'r' })).toMatch(/al menos 2/);
    expect(teamDraftProblem(owner, team, { ...d, name: ' rosa ' })).toMatch(/Ya hay/);
    expect(teamDraftProblem(owner, team, d, '123456', '123456')).toBeNull();
    expect(teamDraftProblem(owner, team, d, '12', '12')).toMatch(/6 dígitos/);
    expect(teamDraftProblem(owner, team, d, '123456', '123457')).toMatch(/no coinciden/);
    expect(teamDraftProblem(owner, team, { ...d, role: 'owner' })).toBeNull();
  });

  it('el admin no crea admins, no toca dueños ni da lo que no tiene', () => {
    const d = { ...newDraft(admin), name: 'Caro' };
    expect(teamDraftProblem(admin, team, d)).toBeNull();
    expect(teamDraftProblem(admin, team, { ...d, role: 'admin' })).toMatch(/Solo el dueño/);
    expect(teamDraftProblem(admin, team, { ...d, permissions: [...d.permissions, 'respaldo'] })).toMatch(/Respaldo/);
    expect(teamDraftProblem(admin, team, { ...draftFromUser(owner), name: 'Jefe' })).toMatch(/Solo el dueño/);
    expect(teamDraftProblem(adminSinEquipo, team, d)).toMatch(/gestionar el equipo/);
  });

  it('siempre queda un dueño activo', () => {
    expect(teamDraftProblem(owner, team, { ...draftFromUser(owner), role: 'admin' })).toMatch(/al menos un dueño/);
  });

  it('desactivar: nunca a uno mismo ni a quien no maneja', () => {
    expect(canDeactivate(owner, team, vendedor)).toBe(true);
    expect(canDeactivate(owner, team, owner)).toBe(false);
    expect(canDeactivate(admin, team, vendedor)).toBe(true);
    expect(canDeactivate(admin, team, adminSinEquipo)).toBe(false);
    expect(canDeactivate(owner, team, { ...vendedor, active: false })).toBe(false);
  });

  it('la lista pone primero a los activos, luego por rol y nombre, y marca a quién puede editar', () => {
    const rows = teamRows(admin, [vendedor, { ...encargado, active: false }, admin, owner]);
    expect(rows.map((r) => [r.user.name, r.editable])).toEqual([
      ['Dueno', false],
      ['Admin', false],
      ['Rosa', true],
      ['Beto', true],
    ]);
    expect(rows[0].permissionCount).toBe(ALL_PERMISSION_IDS.length);
    expect(rows[2].permissionCount).toBe(3);
  });

  it('lo que la pantalla deja guardar, el repositorio lo acepta', async () => {
    let n = 0;
    const r = new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date('2026-12-16T19:30:00.000Z') });
    const jefa = await r.saveUser({ name: 'Jefa', role: 'admin', permissions: ['gestionar_equipo', 'vender', 'descuentos'] }, 'dueno');
    const users = await r.listUsers();
    const actor = users.find((u) => u.id === jefa.id)!;
    const d = { ...newDraft(actor), name: 'Caro' };
    const withDiscount = { ...d, permissions: togglePermission(d.permissions, 'descuentos', true) };
    expect(withDiscount.permissions).toEqual(['vender', 'descuentos']); // sin consultar precios ni historial: la jefa no los tiene
    expect(teamDraftProblem(actor, users, withDiscount, '246800', '246800')).toBeNull();
    const caro = await r.saveUser(withDiscount, actor.id);
    await r.setUserPin(caro.id, '246800', actor.id);
    expect((await r.listUsers()).find((u) => u.id === caro.id)).toMatchObject({ role: 'vendedor', permissions: ['vender', 'descuentos'], pinHash: await hashPin('246800') });
  });
});
