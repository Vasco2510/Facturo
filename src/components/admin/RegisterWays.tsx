import type { ModuleSection } from '../../domain/access';
import { registerWaysFor } from '../../domain/registerWays';

/**
 * Vitrina › Productos: «¿Cómo registrar productos?» (bloque 190, docs/UX.md). Abierta cuando el catálogo recién empieza
 * (ayuda cuando más se necesita) y plegada después (minimalismo).
 */
export function RegisterWays({ allowed, productCount, onGo, onForm }: {
  allowed: readonly ModuleSection[];
  productCount: number;
  onGo?: (section: ModuleSection) => void;
  onForm: () => void;
}) {
  const ways = registerWaysFor(allowed);
  return (
    <details className="card register-ways" open={productCount < 10}>
      <summary><strong>¿Cómo registrar productos?</strong> <span className="muted">— {ways.length} formas, elige la que te acomode</span></summary>
      <ul className="register-ways-list">
        {ways.map((w) => (
          <li key={w.id} className="card inset">
            <strong>{w.title}</strong>
            <p>{w.when}</p>
            <p className="muted">{w.how}</p>
            {w.here ? (
              <button type="button" onClick={onForm}>{w.action}</button>
            ) : (
              onGo && w.section && <button type="button" onClick={() => onGo(w.section!)}>{w.action}</button>
            )}
          </li>
        ))}
      </ul>
      <p className="muted">Uses la que uses, queda anotado quién registró cada producto y cuándo.</p>
    </details>
  );
}
