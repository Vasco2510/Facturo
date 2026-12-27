import { PageHeader } from '../facturo';
import { useEffect, useState } from 'react';
import { backend, repo } from '../../data';
import { ROLE_LABELS, permissionById, type Role } from '../../domain/permissions';
import {
  assignableRoles,
  canDeactivate,
  canManageTeam,
  changeDraftRole,
  draftFromUser,
  newDraft,
  permissionGroups,
  rolePermissionsFor,
  teamDraftProblem,
  teamRows,
  togglePermission,
  type TeamDraft,
} from '../../domain/team';
import type { User } from '../../domain/users';
import { Ico } from '../Ico';
import { PinField, ShowSecret } from '../PinField';

const ROLE_HELP: Record<Role, string> = {
  owner: 'Tiene todos los permisos, siempre. Es el único que crea o cambia administradores.',
  admin: 'Maneja el negocio con los permisos que le marques.',
  vendedor: 'Usa la caja. Puedes darle permisos extra con las casillas.',
};

/**
 * Equipo (bloque 108): crear y editar usuarios con su rol, PIN inicial y casillas de permisos agrupadas por
 * módulo, cada una con su explicación. Las reglas están en domain/team.ts y el repositorio las vuelve a revisar.
 *
 * En la nube (bloque 176) «crear» es invitar: el dueño escribe el correo, nombre, rol y permisos; la persona crea su
 * cuenta con ese correo y queda desactivada hasta que aquí la activen («Ver / reactivar»). Así no hace falta la clave
 * secreta de Supabase. `cloud` (por defecto, según el backend) lo elige.
 */
export function TeamView({ actorId, onChanged, initialUsers = null, cloud = backend.kind === 'supabase' }: { actorId: string; onChanged?: () => void; initialUsers?: User[] | null; cloud?: boolean }) {
  const [users, setUsers] = useState<User[] | null>(initialUsers);
  const [editing, setEditing] = useState<TeamDraft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => setUsers(await repo.listUsers());
  useEffect(() => {
    void reload();
  }, []);

  if (!users) return <p className="muted">Cargando…</p>;
  const actor = users.find((u) => u.id === actorId && u.active);
  if (!actor || !canManageTeam(actor)) return <p className="error">No tienes permiso para gestionar el equipo.</p>;

  const changed = async (text: string) => {
    setEditing(null);
    setError(null);
    setNotice(text);
    await reload();
    onChanged?.();
  };

  if (editing) {
    return (
      <TeamForm
        actor={actor}
        users={users}
        initial={editing}
        cloud={cloud}
        onCancel={() => setEditing(null)}
        onSaved={(text) => void changed(text)}
      />
    );
  }

  const rows = teamRows(actor, users);
  return (
    <div className="team">
      {/* Bloque 213: título con el primario, como las demás pantallas. */}
      <PageHeader
        title="Usuarios"
        description={
          <>
            {actor.role === 'owner' ? 'Crea usuarios y elige qué puede hacer cada uno.' : 'Puedes crear y editar vendedores.'}
            {cloud && ' En la nube, cada persona entra con su correo: la invitas, crea su cuenta con ese correo y la activas aquí.'}
          </>
        }
        actions={
          <button type="button" className="primary" onClick={() => { setNotice(null); setEditing(newDraft(actor)); }}>
            <Ico name="agregar" /> {cloud ? 'Invitar usuario' : 'Nuevo usuario'}
          </button>
        }
      />
      {notice && <p className="ok" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="plain team-list">
        {rows.map(({ user: u, editable, permissionCount }) => (
          <li key={u.id} className={`card team-user${u.active ? '' : ' inactive'}`}>
            <div className="team-user-head">
              <strong><Ico name="usuario" /> {u.name}</strong>
              <span className="badge">{ROLE_LABELS[u.role]}</span>
              {u.id === actor.id && <span className="badge">Tú</span>}
              {u.invited && <span className="badge">Invitación pendiente</span>}
              {!u.active && !u.invited && <span className="badge">{cloud ? 'Desactivado o por activar' : 'Desactivado'}</span>}
            </div>
            <small className="muted">
              {u.role === 'owner' ? 'Todos los permisos' : `${permissionCount} permiso${permissionCount === 1 ? '' : 's'}`}
              {u.email ? ` · ${u.email}` : ''}
              {u.invited ? ' · debe crear su cuenta con ese correo' : u.pinHash ? '' : ' · sin PIN (lo pone al entrar)'}
            </small>
            {editable && (
              <div className="row end wrap">
                {u.invited && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!confirm(`¿Quitar la invitación de ${u.name}?`)) return;
                      try {
                        await repo.deactivateUser(u.id, actor.id);
                        await changed(`Invitación quitada: ${u.name}`);
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    Quitar invitación
                  </button>
                )}
                {u.active && canDeactivate(actor, users, u) && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!confirm(`¿Desactivar a ${u.name}? Ya no podrá entrar; sus ventas se conservan.`)) return;
                      try {
                        await repo.deactivateUser(u.id, actor.id);
                        await changed(`Desactivado: ${u.name}`);
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    Desactivar
                  </button>
                )}
                <button type="button" onClick={() => { setNotice(null); setEditing(draftFromUser(u)); }}>
                  {u.invited ? 'Editar invitación' : u.active ? 'Editar' : 'Ver / reactivar'}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Formulario de un usuario (nuevo o existente). */
export function TeamForm({
  actor,
  users,
  initial,
  cloud = false,
  onCancel,
  onSaved,
}: {
  actor: User;
  users: User[];
  initial: TeamDraft;
  cloud?: boolean;
  onCancel: () => void;
  onSaved: (text: string) => void;
}) {
  const before = initial.id ? users.find((u) => u.id === initial.id) ?? null : null;
  const [draft, setDraft] = useState<TeamDraft>(initial);
  const [pin, setPin] = useState('');
  const [email, setEmail] = useState(before?.email ?? '');
  const [pinConfirm, setPinConfirm] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const roles = assignableRoles(actor);
  const groups = permissionGroups(actor, before, draft);
  const isNew = !before;
  // En la nube, una invitación (nueva o pendiente) lleva correo y no PIN: lo pone la persona al entrar.
  const invite = cloud && (isNew || before?.invited === true);

  const resetToRole = () => {
    const { permissions, skipped } = rolePermissionsFor(actor, before, draft.role);
    setDraft({ ...draft, permissions });
    setInfo(
      skipped.length
        ? `Se pusieron los permisos de ${ROLE_LABELS[draft.role]}, menos los que tú no tienes: ${skipped.map((p) => permissionById(p).label).join(', ')}.`
        : `Se pusieron los permisos de ${ROLE_LABELS[draft.role]}.`,
    );
  };

  return (
    <form
      className="card team-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const problem = teamDraftProblem(actor, users, draft, invite ? '' : pin, invite ? '' : pinConfirm);
        if (problem) return setError(problem);
        if (invite && !/^[^s@]+@[^s@]+.[^s@]+$/.test(email.trim())) return setError('Escribe el correo con que la persona creará su cuenta');
        setBusy(true);
        try {
          const saved = await repo.saveUser(
            { id: draft.id, name: draft.name, role: draft.role, permissions: draft.permissions, active: draft.active, ...(invite ? { email: email.trim() } : {}) },
            actor.id,
          );
          if (pin && !invite) await repo.setUserPin(saved.id, pin, actor.id);
          onSaved(invite ? `Invitación guardada: ${saved.name} (${email.trim().toLowerCase()}). Que cree su cuenta con ese correo y luego actívala aquí.` : isNew ? `Creado: ${saved.name}` : `Guardado: ${saved.name}`);
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <h2>{invite ? (isNew ? 'Invitar usuario' : `Invitación de ${before?.name}`) : isNew ? 'Nuevo usuario' : `Editar a ${before?.name}`}</h2>

      {invite && (
        <label className="field">
          <span>Correo (con este correo crea su cuenta en «Crear mi cuenta»)</span>
          <input type="email" value={email} maxLength={254} autoComplete="off" onChange={(e) => setEmail(e.target.value)} aria-label="Correo" />
        </label>
      )}

      <label className="field">
        <span>Nombre (así aparece al entrar y en las ventas)</span>
        <input value={draft.name} maxLength={40} autoFocus={isNew} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Nombre" />
      </label>

      <fieldset>
        <legend>Rol</legend>
        <div className="team-roles">
          {roles.map((r) => (
            <label key={r} className={`team-role${draft.role === r ? ' selected' : ''}`}>
              <input
                type="radio"
                name="rol"
                checked={draft.role === r}
                onChange={() => {
                  setDraft(changeDraftRole(actor, before, draft, r));
                  setInfo(null);
                }}
              />
              <span>
                <strong>{ROLE_LABELS[r]}</strong>
                <small className="muted">{ROLE_HELP[r]}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {!invite && (
      <fieldset>
        <legend>{isNew ? 'PIN inicial (opcional)' : 'Cambiar el PIN (opcional)'}</legend>
        <small className="muted">
          {isNew
            ? '6 dígitos numéricos. Si lo dejas vacío, la persona crea su PIN la primera vez que entra.'
            : 'Déjalo vacío para no cambiarlo. Útil si la persona olvidó su PIN.'}
        </small>
        <div className="row">
          <PinField label="PIN" value={pin} onChange={setPin} show={showPin} isNew />
          <PinField label="Repite el PIN" value={pinConfirm} onChange={setPinConfirm} show={showPin} isNew />
        </div>
        <ShowSecret checked={showPin} onChange={setShowPin} />
      </fieldset>
      )}

      <div className="row wrap">
        <h3 className="team-perms-title">Permisos</h3>
        {draft.role !== 'owner' && (
          <button type="button" onClick={resetToRole}>↺ Volver a los permisos del rol</button>
        )}
      </div>
      {info && <p className="muted" role="status">{info}</p>}
      {groups.map((g) => (
        <fieldset key={g.module} className="team-module">
          <legend>
            {g.label} <small className="muted">({g.checkedCount} de {g.boxes.length})</small>
          </legend>
          {g.boxes.map((b) => (
            <label key={b.permission.id} className={`team-perm${b.disabled ? ' disabled' : ''}`}>
              <input
                type="checkbox"
                checked={b.checked}
                disabled={b.disabled}
                onChange={(e) => setDraft({ ...draft, permissions: togglePermission(draft.permissions, b.permission.id, e.target.checked) })}
              />
              <span>
                <strong>{b.permission.label}</strong>
                <small>{b.permission.help}</small>
                {b.note && <small className="team-note">{b.note}</small>}
              </span>
            </label>
          ))}
        </fieldset>
      ))}

      {before && !before.active && !before.invited && (
        <label className="check">
          <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
          Reactivar (podrá volver a entrar)
        </label>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="row end team-actions">
        <button type="button" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="primary" disabled={busy}>{invite ? 'Guardar invitación' : isNew ? 'Crear usuario' : 'Guardar cambios'}</button>
      </div>
    </form>
  );
}
