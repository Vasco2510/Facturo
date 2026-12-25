import { useEffect, useState } from 'react';
import { App } from '../App';
import { repo } from '../data';
import type { CloudProfile } from '../data/cloudAuth';
import type { User } from '../domain/users';
import type { CloudAccount } from '../domain/appMenu';

/**
 * La app con backend supabase (bloque 176), ya dentro de la nube: lee el equipo de la base y muestra el ingreso con
 * PIN solo para la persona de la cuenta. Si no se puede leer (sin internet, migración que falta…), un aviso con
 * «Reintentar»; nunca pantalla en blanco. `initialUsers` es para la prueba de humo.
 */
export function CloudApp({ profile, account, initialUsers = null }: { profile: CloudProfile; account?: CloudAccount; initialUsers?: User[] | null }) {
  const [users, setUsers] = useState<User[] | null>(initialUsers);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (initialUsers) return;
    let alive = true;
    setError(null);
    repo.listUsers().then(
      (list) => alive && setUsers(list),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [attempt, initialUsers]);

  if (error) {
    return (
      <div className="app">
        <main>
          <section className="card narrow" role="alert">
            <h2>No se pudo leer el equipo de la nube</h2>
            <p className="error">{error}</p>
            <div className="row end">
              <button type="button" className="primary" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>
            </div>
          </section>
        </main>
      </div>
    );
  }
  if (!users) {
    return (
      <div className="app">
        <main>
          <section className="card narrow">
            <p className="muted">Leyendo los datos de la nube…</p>
          </section>
        </main>
      </div>
    );
  }
  return <App initialUsers={users} onlyUserId={profile.id} account={account} />;
}
