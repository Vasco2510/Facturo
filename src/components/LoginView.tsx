import { useState } from 'react';
import { repo } from '../data';
import { lockText, loginChoices } from '../domain/login';
import { newPinProblem } from '../domain/pin';
import { ROLE_LABELS } from '../domain/permissions';
import type { User } from '../domain/users';
import { Ico } from './Ico';

/**
 * Pantalla de ingreso (bloque 107): elegir usuario con botones grandes y escribir su PIN.
 * Si el usuario aún no tiene PIN, lo crea aquí antes de entrar.
 * En local el PIN es una barrera de este equipo; en la nube (bloque 176) se revisa en la base y solo aparece la persona
 * de la cuenta (`users` ya viene filtrado).
 */
export function LoginView({ users, onLogin }: { users: User[]; onLogin: (user: User) => void }) {
  const [chosen, setChosen] = useState<User | null>(null);
  const choices = loginChoices(users);

  if (chosen && !chosen.pinHash) {
    return <NewPinForm user={chosen} onDone={(u) => onLogin(u)} onCancel={() => setChosen(null)} />;
  }
  if (chosen) return <PinForm user={chosen} onOk={() => onLogin(chosen)} onCancel={() => setChosen(null)} />;

  return (
    <section className="card login">
      <h2 className="login-title">¿Quién entra?</h2>
      {choices.length === 0 && <p className="error">No hay usuarios activos.</p>}
      <div className="login-users">
        {choices.map((u) => (
          <button key={u.id} type="button" className="big login-user" onClick={() => setChosen(u)}>
            <span><Ico name="usuario" /> {u.name}</span>
            <small className="muted">{ROLE_LABELS[u.role]}{u.pinHash ? '' : ' · sin PIN'}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

function PinForm({ user, onOk, onCancel }: { user: User; onOk: () => void; onCancel: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        let r: Awaited<ReturnType<typeof repo.checkPin>>;
        try {
          r = await repo.checkPin(user.id, pin);
        } catch (err) {
          setBusy(false);
          setPin('');
          return setError((err as Error).message);
        }
        setBusy(false);
        setPin('');
        if (r.kind === 'ok') return onOk();
        if (r.kind === 'locked') return setError(lockText(r.ms));
        if (r.kind === 'wrong') return setError(`PIN incorrecto. Te quedan ${r.left} intento${r.left === 1 ? '' : 's'}.`);
        setError('Este usuario aún no tiene PIN.');
      }}
    >
      <h2>Hola, {user.name}</h2>
      <p className="muted">Escribe tu PIN.</p>
      <input autoFocus type="password" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value)} aria-label="PIN" />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row end">
        <button type="button" onClick={onCancel}>Volver</button>
        <button type="submit" className="primary" disabled={busy}>Entrar</button>
      </div>
    </form>
  );
}

/** Primera vez: el usuario crea su PIN y entra. */
function NewPinForm({ user, onDone, onCancel }: { user: User; onDone: (u: User) => void; onCancel: () => void }) {
  return (
    <ChangePinForm
      title={`Hola, ${user.name}: crea tu PIN`}
      userId={user.id}
      onDone={async () => {
        const fresh = (await repo.listUsers()).find((u) => u.id === user.id);
        onDone(fresh ?? user);
      }}
      onCancel={onCancel}
    />
  );
}

/** Poner o cambiar el PIN propio (se usa al entrar la primera vez y en Admin › Cambiar mi PIN). */
export function ChangePinForm({ title, userId, onDone, onCancel }: { title: string; userId: string; onDone: () => void; onCancel: () => void }) {
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="card narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        const problem = newPinProblem(pin, confirm);
        if (problem) return setError(problem);
        try {
          await repo.setUserPin(userId, pin, userId);
        } catch (err) {
          return setError((err as Error).message);
        }
        onDone();
      }}
    >
      <h2>{title}</h2>
      <p className="muted">De 4 a 6 dígitos. Es una protección básica en este equipo; no se lo digas a nadie.</p>
      <input autoFocus type="password" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="PIN nuevo" value={pin} onChange={(e) => setPin(e.target.value)} aria-label="PIN nuevo" />
      <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="Repite el PIN" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Repite el PIN" />
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="primary">Guardar PIN</button>
      </div>
    </form>
  );
}
