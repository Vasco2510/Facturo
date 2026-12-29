// Bloque 218: aviso fijo del modo demo. Que nadie confunda la demo con una tienda de verdad y que sepa cómo entrar.
import { DEMO_PIN, DEMO_USERS } from '../data/demoClock';

export function DemoBanner() {
  return (
    <p className="demo-banner" role="note">
      <strong>Demo</strong> con datos ficticios: entra como {DEMO_USERS.owner} o {DEMO_USERS.seller} con el PIN{' '}
      <span className="demo-pin">{DEMO_PIN}</span>. Lo que hagas se borra al recargar.
    </p>
  );
}
