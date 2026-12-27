import { useState } from 'react';
import { MadeWithFacturo } from './FacturoLogo';
import { repo } from '../data';
import { lockText, loginChoices } from '../domain/login';
import { needsPinUpgrade, newPinProblem, PIN_HINT } from '../domain/pin';
import { can, ROLE_LABELS } from '../domain/permissions';
import type { User } from '../domain/users';
import { Ico } from './Ico';
import { PinField, ShowSecret } from './PinField';

/**
 * Cómo recuperar el PIN olvidado (bloque 246). En la nube: con la contraseña de la cuenta (la sesión ya es de esa
 * persona). En local: otra persona del equipo con «gestionar el equipo» lo autoriza con su PIN.
 */
export interface PinRecovery {
  /** Revisa la contraseña de la cuenta; devuelve el problema o null si es correcta. */
  verifyPassword: (password: string) => Promise<string | null>;
}

/**
 * Pantalla de ingreso (bloque 107): elegir usuario con botones grandes y escribir su PIN.
 * Si el usuario aún no tiene PIN, lo crea aquí antes de entrar. Bloque 246: PIN de 6 dígitos (los de antes sirven
 * para entrar y se cambian en el acto), «Ver PIN» a voluntad y «¿Olvidaste tu PIN?».
 * En local el PIN es una barrera de este equipo; en la nube (bloque 176) se revisa en la base y solo aparece la persona
 * de la cuenta (`users` ya viene filtrado).
 */
export function LoginView({ users, onLogin, recovery }: { users: User[]; onLogin: (user: User) => void; recovery?: PinRecovery }) {
  const [chosen, setChosen] = useState<User | null>(null);
  const [step, setStep] = useState<'pin' | 'olvido' | 'nuevo' | 'subir'>('pin');
  const [actorId, setActorId] = useState<string | null>(null);
  const choices = loginChoices(users);
  const back = () => {
    setChosen(null);
    setStep('pin');
    setActorId(null);
  };
  const enterFresh = async (u: User) => onLogin((await repo.listUsers()).find((x) => x.id === u.id) ?? u);

  if (chosen && !chosen.pinHash) {
    return <ChangePinForm title={`Hola, ${chosen.name}: crea tu PIN`} userId={chosen.id} onDone={() => void enterFresh(chosen)} onCancel={back} />;
  }
  if (chosen && step === 'subir') {
    return (
      <ChangePinForm
        title="Ahora el PIN tiene 6 dígitos"
        intro={`Tu PIN de antes ya no se usará. Crea uno de ${PIN_HINT} para seguir.`}
        userId={chosen.id}
        onDone={() => void enterFresh(chosen)}
        onCancel={back}
      />
    );
  }
  if (chosen && step === 'nuevo') {
    return (
      <ChangePinForm
        title={`${chosen.name}: crea tu PIN nuevo`}
        userId={chosen.id}
        actorId={actorId ?? chosen.id}
        onDone={() => void enterFresh(chosen)}
        onCancel={back}
      />
    );
  }
  if (chosen && step === 'olvido') {
    return recovery ? (
      <ForgotWithPassword user={chosen} recovery={recovery} onOk={() => setStep('nuevo')} onCancel={() => setStep('pin')} />
    ) : (
      <ForgotWithHelper
        user={chosen}
        helpers={users.filter((u) => u.id !== chosen.id && u.active && u.pinHash && can(u, 'gestionar_equipo'))}
        onOk={(helperId) => {
          setActorId(helperId);
          setStep('nuevo');
        }}
        onCancel={() => setStep('pin')}
      />
    );
  }
  if (chosen) {
    return (
      <PinForm
        user={chosen}
        onOk={(pinUsed) => (needsPinUpgrade(pinUsed) ? setStep('subir') : onLogin(chosen))}
        onForgot={() => setStep('olvido')}
        onCancel={back}
      />
    );
  }

  return (
    <section className="card login">
      <h2 className="login-title">¿Quién entra?</h2>
      {choices.length === 0 && <p className="error">No hay usuarios activos.</p>}
      <div className="login-users">
        {choices.map((u) => (
          <button key={u.id} type="button" className="big login-user" onClick={() => setChosen(u)}>
            <span><Ico name="usuario" /> {u.name}</span>
            {/* Bloque 210: el rol solo si dice algo distinto del nombre («Dueño · Dueño» no). */}
            {(() => {
              const parts = [ROLE_LABELS[u.role] === u.name ? '' : ROLE_LABELS[u.role], u.pinHash ? '' : 'sin PIN: lo creas al entrar'].filter(Boolean);
              return parts.length ? <small className="muted">{parts.join(' · ')}</small> : null;
            })()}
          </button>
        ))}
      </div>
      <MadeWithFacturo />
    </section>
  );
}

function PinForm({ user, onOk, onForgot, onCancel }: { user: User; onOk: (pinUsed: string) => void; onForgot: () => void; onCancel: () => void }) {
  const [pin, setPin] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const used = pin;
        setBusy(true);
        let r: Awaited<ReturnType<typeof repo.checkPin>>;
        try {
          r = await repo.checkPin(user.id, used);
        } catch (err) {
          setBusy(false);
          setPin('');
          return setError((err as Error).message);
        }
        setBusy(false);
        setPin('');
        if (r.kind === 'ok') return onOk(used);
        if (r.kind === 'locked') return setError(lockText(r.ms));
        if (r.kind === 'wrong') return setError(`PIN incorrecto. Te quedan ${r.left} intento${r.left === 1 ? '' : 's'}.`);
        setError('Este usuario aún no tiene PIN.');
      }}
    >
      <h2>Hola, {user.name}</h2>
      <p className="muted" id="pin-entrar-ayuda">Escribe tu PIN de {PIN_HINT}.</p>
      <PinField id="pin-entrar" label="PIN" value={pin} onChange={setPin} show={show} autoFocus />
      <ShowSecret checked={show} onChange={setShow} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row end">
        <button type="button" className="link" onClick={onForgot}>¿Olvidaste tu PIN?</button>
        <button type="button" onClick={onCancel}>Volver</button>
        <button type="submit" className="primary" disabled={busy}>Entrar</button>
      </div>
    </form>
  );
}

/** Nube: la contraseña de la cuenta prueba que es la misma persona; después crea un PIN nuevo. */
function ForgotWithPassword({ user, recovery, onOk, onCancel }: { user: User; recovery: PinRecovery; onOk: () => void; onCancel: () => void }) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        if (!password) return setError('Escribe la contraseña de tu cuenta.');
        setBusy(true);
        const problem = await recovery.verifyPassword(password).catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
        setBusy(false);
        setPassword('');
        if (problem) return setError(problem);
        onOk();
      }}
    >
      <h2>{user.name}: ¿olvidaste tu PIN?</h2>
      <p className="muted">Escribe la contraseña de tu cuenta (la del correo). Si es correcta, creas un PIN nuevo en el acto.</p>
      <label>
        Contraseña de la cuenta
        <input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <ShowSecret checked={show} onChange={setShow} label="Ver contraseña" />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row end">
        <button type="button" onClick={onCancel}>Volver</button>
        <button type="submit" className="primary" disabled={busy}>Seguir</button>
      </div>
    </form>
  );
}

/** Local: alguien del equipo que puede gestionarlo lo autoriza con su PIN. */
function ForgotWithHelper({ user, helpers, onOk, onCancel }: { user: User; helpers: User[]; onOk: (helperId: string) => void; onCancel: () => void }) {
  const [helperId, setHelperId] = useState(helpers[0]?.id ?? '');
  const [pin, setPin] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (helpers.length === 0) {
    return (
      <section className="card narrow">
        <h2>{user.name}: ¿olvidaste tu PIN?</h2>
        <p>
          En este equipo nadie más puede autorizar un PIN nuevo. Pide al dueño que te ponga uno en Equipo › Usuarios; si
          el dueño es quien lo olvidó, restaura un respaldo o escribe al soporte.
        </p>
        <div className="row end">
          <button type="button" onClick={onCancel}>Volver</button>
        </div>
      </section>
    );
  }
  return (
    <form
      className="card narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const r = await repo.authorizeStep({ currentId: user.id, authorizerId: helperId, permission: 'gestionar_equipo', pin }).catch(
          (err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }),
        );
        setBusy(false);
        setPin('');
        if (!r.ok) return setError(r.error);
        onOk(helperId);
      }}
    >
      <h2>{user.name}: ¿olvidaste tu PIN?</h2>
      <p className="muted">Quien administra el equipo escribe su PIN para que crees uno nuevo.</p>
      <label>
        Autoriza
        <select value={helperId} onChange={(e) => setHelperId(e.target.value)}>
          {helpers.map((h) => (
            <option key={h.id} value={h.id}>{h.name}</option>
          ))}
        </select>
      </label>
      <PinField label="PIN de quien autoriza" value={pin} onChange={setPin} show={show} />
      <ShowSecret checked={show} onChange={setShow} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row end">
        <button type="button" onClick={onCancel}>Volver</button>
        <button type="submit" className="primary" disabled={busy}>Autorizar</button>
      </div>
    </form>
  );
}

/** Poner o cambiar el PIN (al entrar la primera vez, al subir a 6 dígitos, al recuperarlo y en «Mi PIN»). */
export function ChangePinForm({
  title,
  intro,
  userId,
  actorId,
  onDone,
  onCancel,
}: {
  title: string;
  intro?: string;
  userId: string;
  /** Quién lo cambia (otra persona al recuperar en local). Por defecto, la misma. */
  actorId?: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="card narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        const problem = newPinProblem(pin, confirm);
        if (problem) return setError(problem);
        try {
          await repo.setUserPin(userId, pin, actorId ?? userId);
        } catch (err) {
          return setError((err as Error).message);
        }
        onDone();
      }}
    >
      <h2>{title}</h2>
      <p className="muted" id="pin-nuevo-ayuda">
        {intro ?? `${PIN_HINT[0].toUpperCase()}${PIN_HINT.slice(1)}. Es una protección básica; no se lo digas a nadie.`}
      </p>
      <PinField id="pin-nuevo" label="PIN nuevo" value={pin} onChange={setPin} show={show} autoFocus isNew />
      <PinField label="Repite el PIN" value={confirm} onChange={setConfirm} show={show} isNew />
      <ShowSecret checked={show} onChange={setShow} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row end">
        <button type="button" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="primary">Guardar PIN</button>
      </div>
    </form>
  );
}
