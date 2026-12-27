import { useEffect, useRef } from 'react';
import { QrSvg } from '../print/BoletaPaper';
import { yapePanel, type YapeSettings } from '../domain/yapeQr';

/**
 * Panel del cobro con Yape (bloque 266): el QR de la tienda grande (negro sobre blanco fijo, como el papel), el monto,
 * el número y el titular. Se carga aparte (`lazy`) para que la Caja no baje el codificador de QR hasta elegir Yape.
 */
export default function YapePanel({ yape, amountText }: { yape: YapeSettings; amountText: string }) {
  const p = yapePanel(yape, amountText);
  const ref = useRef<HTMLElement>(null);
  // Al elegir Yape, el QR entra a la vista (en el celular queda debajo de los botones de medio de pago).
  useEffect(() => ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), []);
  return (
    <section ref={ref} className="yape-panel" aria-label="Cobro con Yape">
      <p className="yape-amount">{p.title}</p>
      {yape.qrText && <QrSvg text={yape.qrText} level="M" label="QR de Yape de la tienda" className="qr yape-qr" />}
      {(p.phone || p.holder) && (
        <p className="yape-who">
          {p.phone && <strong>{p.phone}</strong>}
          {p.holder && <span>{p.holder}</span>}
        </p>
      )}
      <ol className="yape-steps">
        {p.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </section>
  );
}
