/**
 * Equipo, PIN y autorizaciones (bloque 176). En la nube: el PIN se revisa en la base (nunca vuelve el hash), los
 * usuarios nuevos son invitaciones con correo que el equipo activa, y autorizar con el PIN de otro deja un permiso de
 * un solo uso. En local: checkPin y authorizeStep usan el hash de este equipo con el mismo bloqueo.
 */
import { describe, expect, it } from 'vitest';
import { LOCK_MS } from '../domain/login';
import { hashPin } from '../domain/pin';
import { CLOUD_PIN_MARK } from './cloudStockRows';
import { LocalRepository, MemoryStore } from './localRepository';
import { PosError } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

async function rejects(p: Promise<unknown>, text: RegExp | string) {
  await expect(p).rejects.toBeInstanceOf(PosError);
  await expect(p).rejects.toThrow(text);
}

function cloud() {
  const db = new FakeCloudDb();
  db.stock.addMember('u-beto', 'Beto', 'vendedor');
  return { db, repo: new SupabaseRepository(db, { now: () => new Date('2026-12-17T15:00:00Z') }) };
}

describe('SupabaseRepository: equipo y PIN en la nube', () => {
  it('lista el equipo sin el hash del PIN; cada uno pone el suyo y se revisa en la base con bloqueo', async () => {
    const { db, repo } = cloud();
    const users = await repo.listUsers();
    expect(users.map((u) => [u.id, u.name, u.role, u.pinHash])).toEqual([['u-duena', 'Dueña', 'owner', null], ['u-beto', 'Beto', 'vendedor', null]]);
    expect(users[0].email).toBe('duena@tienda.test');
    expect(await repo.checkPin('u-duena', '246800')).toEqual({ kind: 'needs-pin' });
    await rejects(repo.setUserPin('u-duena', '12', 'u-duena'), '6 dígitos');
    await repo.setUserPin('u-duena', '246800', 'u-duena');
    expect((await repo.listUsers())[0].pinHash).toBe(CLOUD_PIN_MARK);
    expect(JSON.stringify(await db.rpc('team_members'))).not.toContain('246800');
    expect(await repo.checkPin('u-duena', '111100')).toEqual({ kind: 'wrong', left: 4 });
    expect(await repo.checkPin('u-duena', '246800')).toEqual({ kind: 'ok' });
    for (let i = 0; i < 4; i++) expect((await repo.checkPin('u-duena', '0001')).kind).toBe('wrong');
    expect(await repo.checkPin('u-duena', '0001')).toEqual({ kind: 'locked', ms: LOCK_MS });
    expect((await repo.checkPin('u-duena', '246800')).kind).toBe('locked');
    // Solo la persona de la sesión: no se revisa el PIN de otro desde aquí.
    await rejects(repo.checkPin('u-beto', '123400'), 'solo entra la persona de la cuenta');
    // Un vendedor no ve correos ajenos.
    db.userId = 'u-beto';
    expect((await repo.listUsers()).find((u) => u.id === 'u-duena')?.email).toBeUndefined();
    // No hay PIN de Admin que leer en la nube.
    expect(await repo.getAdminPinHash()).toBeNull();
    await rejects(repo.setAdminPinHash('a'.repeat(64)), 'no hay PIN de Admin');
  });

  it('crear es invitar con correo; la persona crea su cuenta y queda desactivada hasta que la activen', async () => {
    const { db, repo } = cloud();
    await rejects(repo.saveUser({ name: 'Nueva', role: 'vendedor' }, 'u-duena'), 'escribe su correo');
    await rejects(repo.saveUser({ name: 'beto', role: 'vendedor', email: 'x@tienda.pe' }, 'u-duena'), 'Ya hay un usuario llamado');
    const inv = await repo.saveUser({ name: 'Nueva', role: 'vendedor', email: ' Nueva@Tienda.PE ', permissions: ['vender', 'descuentos'] }, 'u-duena');
    expect(inv).toMatchObject({ name: 'Nueva', invited: true, active: false, email: 'nueva@tienda.pe', permissions: ['vender', 'descuentos'] });
    expect(inv.id.startsWith('invitacion:')).toBe(true);
    await rejects(repo.saveUser({ name: 'Otra', role: 'vendedor', email: 'nueva@tienda.pe' }, 'u-duena'), 'invitación pendiente');
    await rejects(repo.saveUser({ name: 'Jefa', role: 'owner', email: 'jefa@tienda.pe' }, 'u-duena'), 'se invita como administrador');
    await rejects(repo.setUserPin(inv.id, '123400', 'u-duena'), 'Una invitación no tiene PIN');
    const renamed = await repo.saveUser({ id: inv.id, name: 'Nueva Persona', role: 'vendedor', permissions: ['vender'] }, 'u-duena');
    expect(renamed).toMatchObject({ id: inv.id, name: 'Nueva Persona', email: 'nueva@tienda.pe', permissions: ['vender'] });
    const tmp = await repo.saveUser({ name: 'Temporal', role: 'vendedor', email: 'tmp@tienda.pe' }, 'u-duena');
    expect((await repo.deactivateUser(tmp.id, 'u-duena')).active).toBe(false);
    expect((await repo.listUsers()).some((u) => u.id === tmp.id)).toBe(false);
    // Un vendedor no invita.
    db.userId = 'u-beto';
    await rejects(repo.saveUser({ name: 'Equis', role: 'vendedor', email: 'equis@tienda.pe' }, 'u-beto'), 'No tienes permiso para gestionar el equipo');
    // La persona crea su cuenta con ese correo: queda con los datos de la invitación, desactivada.
    db.userId = 'u-duena';
    db.stock.acceptInvite('nueva@tienda.pe', 'u-nueva');
    const pending = (await repo.listUsers()).find((u) => u.id === 'u-nueva');
    expect(pending).toMatchObject({ name: 'Nueva Persona', active: false, permissions: ['vender'] });
    expect(pending?.invited).toBeUndefined();
    const active = await repo.saveUser({ id: 'u-nueva', name: 'Nueva Persona', role: 'vendedor', active: true }, 'u-duena');
    expect(active.active).toBe(true);
    expect((await repo.listActivity()).some((a) => a.kind === 'equipo' && a.detail.includes('lo reactivó'))).toBe(true);
    // Siempre queda un dueño activo.
    await rejects(repo.deactivateUser('u-duena', 'u-duena'), 'al menos un dueño');
  });

  it('autorizar con el PIN de otro deja un permiso de un solo uso (registrar un código en la caja)', async () => {
    const { db, repo } = cloud();
    await repo.setUserPin('u-duena', '246800', 'u-duena');
    // La dueña se autoriza sola, sin PIN.
    expect(await repo.authorizeStep({ currentId: 'u-duena', authorizerId: 'u-duena', permission: 'productos', pin: '' })).toMatchObject({ ok: true, by: 'Dueña' });
    db.userId = 'u-beto';
    const input = { barcode: 'Q-1', name: 'Rápido', priceCents: 250, stock: 3, unit: 'und' as const, active: true };
    await rejects(repo.saveProduct(input, 'Beto', { authorized: true }), 'pide la autorización');
    expect(await repo.authorizeStep({ currentId: 'u-beto', authorizerId: 'u-beto', permission: 'productos', pin: '' })).toEqual({ ok: false, error: 'Beto no tiene permiso para ver y editar productos' });
    expect(await repo.authorizeStep({ currentId: 'u-beto', authorizerId: 'u-duena', permission: 'productos', pin: '111100' })).toEqual({ ok: false, error: 'PIN de Dueña incorrecto. Quedan 4 intentos.' });
    const ok = await repo.authorizeStep({ currentId: 'u-beto', authorizerId: 'u-duena', permission: 'productos', pin: '246800' });
    expect(ok).toMatchObject({ ok: true, by: 'Dueña (pidió Beto)', user: { id: 'u-duena' } });
    const p = await repo.saveProduct(input, 'Beto', { authorized: true });
    expect(p).toMatchObject({ barcode: 'Q-1', stock: 3 });
    // Se gastó: otro registro pide otra autorización.
    await rejects(repo.saveProduct({ ...input, barcode: 'Q-2' }, 'Beto', { authorized: true }), 'pide la autorización');
    expect((await repo.listActivity()).some((a) => a.kind === 'seguridad' && a.detail === 'Dueña autorizó con su PIN «ver y editar productos» para Beto')).toBe(true);
    expect(await repo.authorizeStep({ currentId: 'u-beto', authorizerId: '', permission: 'productos', pin: '' })).toEqual({ ok: false, error: 'Elige quién autoriza' });
  });
});

describe('LocalRepository: PIN y autorización', () => {
  it('checkPin con el hash de este equipo y el bloqueo; authorizeStep con el PIN de otro', async () => {
    const attempts = new MemoryStore();
    const r = new LocalRepository(new MemoryStore(), { now: () => new Date('2026-12-17T15:00:00Z'), attempts });
    const owner = (await r.listUsers())[0];
    expect(await r.checkPin(owner.id, '246800')).toEqual({ kind: 'needs-pin' });
    await r.setUserPin(owner.id, '246800', owner.id);
    expect((await r.listUsers())[0].pinHash).toBe(await hashPin('246800'));
    expect(await r.checkPin(owner.id, '111100')).toEqual({ kind: 'wrong', left: 4 });
    expect(await r.checkPin(owner.id, '246800')).toEqual({ kind: 'ok' });
    const ana = await r.saveUser({ name: 'Ana', role: 'vendedor' }, owner.id);
    expect(await r.authorizeStep({ currentId: ana.id, authorizerId: owner.id, permission: 'descuentos', pin: '0000' })).toEqual({ ok: false, error: 'PIN de Dueño incorrecto. Quedan 4 intentos.' });
    expect(await r.authorizeStep({ currentId: ana.id, authorizerId: owner.id, permission: 'descuentos', pin: '246800' })).toMatchObject({ ok: true, by: 'Dueño (pidió Ana)' });
    expect(await r.authorizeStep({ currentId: owner.id, authorizerId: owner.id, permission: 'descuentos', pin: '' })).toMatchObject({ ok: true, by: 'Dueño' });
    await rejects(r.checkPin('nadie', '123400'), 'no existe');
  });
});
