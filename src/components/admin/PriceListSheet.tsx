import type { PriceListSection } from '../../domain/priceList';

/** Hoja de la lista de precios para imprimir o guardar en PDF (bloque 78). */
export function PriceListSheet({ sections, title, businessName }: { sections: PriceListSection[]; title: string; businessName: string }) {
  const withWholesale = sections.some((s) => s.items.some((i) => i.wholesale));
  return (
    <div className="price-list">
      <h1>{businessName}</h1>
      <p>{title}</p>
      {sections.map((s) => (
        <section key={s.category}>
          <h2>{s.category}</h2>
          <table>
            <thead>
              <tr><th>Producto</th><th>Código</th><th>Precio</th>{withWholesale && <th>Por mayor</th>}</tr>
            </thead>
            <tbody>
              {s.items.map((i) => (
                <tr key={i.productId}>
                  <td>{i.name}</td>
                  <td className="code">{i.code}</td>
                  <td className="price">{i.price} <small>{i.unit}</small></td>
                  {withWholesale && <td>{i.wholesale}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <p className="small">Precios con IGV incluido.</p>
    </div>
  );
}
