import { useMemo } from 'react';
import { boletaPaper, type Boleta } from '../domain/boleta';
import { qrMatrix, qrSvgPath, QR_QUIET, type QrLevel } from '../domain/qr';

/**
 * Código QR en SVG. Negro sobre blanco fijo (no usa el tema): un lector de QR necesita ese contraste, igual que el
 * papel del ticket.
 */
export function QrSvg({ text, level = 'M', label, className }: { text: string; level?: QrLevel; label: string; className?: string }) {
  const { size, d } = useMemo(() => {
    const m = qrMatrix(text, level);
    return { size: m.length + QR_QUIET * 2, d: qrSvgPath(m) };
  }, [text, level]);
  return (
    <svg className={className ?? 'qr'} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** La boleta en papel de 80 mm: las mismas filas que la imagen JPG (`boletaPaper`). */
export function BoletaPaper({ b }: { b: Boleta }) {
  const rows = useMemo(() => boletaPaper(b), [b]);
  return (
    <div className={b.test ? 'boleta-paper is-test' : 'boleta-paper'}>
      {rows.map((r, i) => {
        switch (r.kind) {
          case 'stamp':
            return <div key={i} className="boleta-stamp">{r.text}</div>;
          case 'rule':
            return <hr key={i} />;
          case 'qr':
            return <QrSvg key={i} text={r.text} label={r.label} className="boleta-qr" />;
          case 'pair':
            return (
              <div key={i} className={['boleta-pair', r.strong && 'strong', r.big && 'big'].filter(Boolean).join(' ')}>
                <span>{r.left}</span>
                <span>{r.right}</span>
              </div>
            );
          default:
            return (
              <div key={i} className={['boleta-text', r.center && 'center', r.strong && 'strong', r.big && 'big', r.small && 'small'].filter(Boolean).join(' ')}>
                {r.text}
              </div>
            );
        }
      })}
    </div>
  );
}
