import type { ProductGuide } from '../domain/portionGuide';
import { formatPEN } from '../domain/money';
import { ProductThumb } from '../components/ProductThumb';

/** Hoja de guía de porciones para pegar en el mostrador (bloque 152): una tarjeta por producto con su tabla de equivalencias. */
export function PortionGuideSheet({ guides, businessName, withPhotos = false }: { guides: ProductGuide[]; businessName?: string; withPhotos?: boolean }) {
  return (
    <div className="portion-sheet">
      {businessName && <h1 className="portion-title">{businessName} · Guía de porciones</h1>}
      <div className="portion-cards">
        {guides.map((g) => (
          <section className="portion-card" key={g.productId}>
            <header>
              {withPhotos && <ProductThumb productId={g.productId} name={g.name} />}
              <div>
                <h2>{g.name}</h2>
                <strong className="portion-kg">{g.pricePerKg}</strong>
              </div>
            </header>
            <table>
              <tbody>
                {g.rows.map((r, i) => (
                  <tr key={`${r.kind}-${i}`} className={r.kind === 'portion' ? 'portion-fixed' : undefined}>
                    <th scope="row">{r.label}</th>
                    <td>{r.kind === 'portion' ? `${r.text} · ${formatPEN(r.amountCents)}` : r.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {g.minText && <small>{g.minText}</small>}
          </section>
        ))}
      </div>
    </div>
  );
}
