import { ean13Svg } from '../domain/ean13';
import type { ShelfLabel } from '../domain/labels';

/** Hoja de etiquetas de góndola: nombre, precio y código de barras, en grilla A4. */
export function LabelsSheet({ labels, businessName }: { labels: ShelfLabel[]; businessName?: string }) {
  return (
    <div className="labels-sheet">
      {labels.map((l, i) => (
        <div className="shelf-label" key={`${l.productId}-${i}`}>
          <div className="shelf-name">{l.name}</div>
          <div className="shelf-price">
            {l.price} <small>{l.unit}</small>
          </div>
          {l.ean13 ? (
            // El SVG lo genera nuestro propio codificador y solo lleva dígitos.
            <div className="shelf-barcode" dangerouslySetInnerHTML={{ __html: ean13Svg(l.ean13) }} />
          ) : (
            <div className="shelf-code">{l.code}</div>
          )}
          {businessName && <div className="shelf-shop">{businessName}</div>}
        </div>
      ))}
    </div>
  );
}
