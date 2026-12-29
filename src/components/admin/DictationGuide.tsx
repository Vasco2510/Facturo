import { GUIDE_EXAMPLE, guideHint, type DictationGuide as Guide } from '../../domain/dictationGuide';

/** Lo que conviene decir al dictar un producto, con ✓ en lo que ya se entendió (bloque 192). */
export function DictationGuide({ guide }: { guide: Guide }) {
  const hint = guideHint(guide);
  return (
    <div className="dictation-guide card inset" aria-label="Qué decir">
      <p><strong>Qué decir</strong> <span className="muted">(en cualquier orden, como hablas)</span></p>
      <p className="muted">Ejemplo: {GUIDE_EXAMPLE}</p>
      <ul>
        {guide.rows.map((r) => (
          <li key={r.key} className={r.done ? (r.unsure ? 'unsure' : 'done') : ''}>
            <span aria-hidden="true">{r.done ? (r.unsure ? '?' : '✓') : '○'}</span>{' '}
            <strong>{r.label}</strong>
            {r.required && !r.done && <span className="muted"> (obligatorio)</span>}
            {r.done ? <span>: {r.heard}{r.unsure ? ' — revísalo' : ''}</span> : <span className="muted"> — {r.example}</span>}
          </li>
        ))}
      </ul>
      <p className={hint ? 'warn-text' : 'ok'} aria-live="polite">{hint ?? 'Ya está lo necesario para guardar. Lo demás ayuda a tus reportes.'}</p>
    </div>
  );
}
