import { useEffect, useState } from 'react';
import { DEFAULT_PIN, hashPin, newPinProblem, verifyPin } from '../../domain/pin';
import { repo } from '../../data';

/** Pide el PIN antes de mostrar Admin. Si aún es 0000, obliga a cambiarlo. */
export function AdminGate({ onUnlock, onCancel }: { onUnlock: () => void; onCancel: () => void }) {
  const [stored, setStored] = useState<string | null | undefined>(undefined);
  const [pin, setPin] = useState('');
  const [mustChange, setMustChange] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    repo.getAdminPinHash().then(setStored);
  }, []);

  if (stored === undefined) return <p className="muted">Cargando…</p>;
  if (mustChange) return <ChangePin title="Crea tu PIN de Admin" onDone={onUnlock} onCancel={onCancel} />;

  return (
    <form
      className="card narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!(await verifyPin(pin, stored))) {
          setError('PIN incorrecto');
          setPin('');
          return;
        }
        if (stored == null) setMustChange(true);
        else onUnlock();
      }}
    >
      <h2>Admin</h2>
      <p className="muted">Ingresa el PIN de administrador.{stored == null ? ` El PIN inicial es ${DEFAULT_PIN}.` : ''}</p>
      <input autoFocus type="password" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value)} aria-label="PIN" />
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" onClick={onCancel}>Volver</button>
        <button type="submit" className="primary">Entrar</button>
      </div>
    </form>
  );
}

export function ChangePin({ title, onDone, onCancel }: { title: string; onDone: () => void; onCancel: () => void }) {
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
        await repo.setAdminPinHash(await hashPin(pin));
        onDone();
      }}
    >
      <h2>{title}</h2>
      <p className="muted">De 4 a 6 dígitos. Es una protección básica en este equipo; el control real de usuarios llegará con el login.</p>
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
