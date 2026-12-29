import { productLabel, labelOrId } from '../../domain/productProfile';
import { useEffect, useState } from 'react';
import { formatPEN, parsePEN } from '../../domain/money';
import type { ScheduledPrice } from '../../domain/scheduledPrices';
import type { Product } from '../../domain/types';
import { repo } from '../../data';

const STATUS: Record<ScheduledPrice['status'], string> = { pendiente: 'Pendiente', aplicado: 'Aplicado', cancelado: 'Cancelado', omitido: 'No se aplicó' };

/** Precios programados (bloque 72): un precio nuevo que rige desde una fecha; se puede cancelar antes. */
export function ScheduledPrices(props: { products: Product[]; user: string; onDone: (msg: string) => void }) {
  const [list, setList] = useState<ScheduledPrice[]>([]);
  const [productId, setProductId] = useState('');
  const [price, setPrice] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = () => repo.listScheduledPrices().then(setList);
  useEffect(() => {
    void load();
  }, []);

  const name = (id: string) => labelOrId(props.products.find((p) => p.id === id), 'Producto borrado');
  const active = [...props.products].filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const current = props.products.find((p) => p.id === productId);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cents = parsePEN(price);
    if (cents == null) return setError('Escribe el precio nuevo, por ejemplo 4.50');
    try {
      const sp = await repo.schedulePrice({ productId, priceCents: cents, startsOn, user: props.user });
      setPrice('');
      setStartsOn('');
      await load();
      props.onDone(`Precio programado: ${name(sp.productId)} a ${formatPEN(sp.priceCents)} desde el ${sp.startsOn}`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function cancel(sp: ScheduledPrice) {
    if (!confirm(`¿Cancelar el precio de ${name(sp.productId)} a ${formatPEN(sp.priceCents)} desde el ${sp.startsOn}?`)) return;
    try {
      await repo.cancelScheduledPrice(sp.id, props.user);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const recent = list.filter((s) => s.status !== 'pendiente').slice(0, 10);
  const pending = list.filter((s) => s.status === 'pendiente').sort((a, b) => a.startsOn.localeCompare(b.startsOn));

  return (
    <details className="bulk-prices">
      <summary>Precios programados{pending.length ? ` (${pending.length} pendiente${pending.length === 1 ? '' : 's'})` : ''}</summary>
      <form className="row wrap" onSubmit={add}>
        <select aria-label="Producto" value={productId} onChange={(e) => setProductId(e.target.value)}>
          <option value="">Producto…</option>
          {active.map((p) => (
            <option key={p.id} value={p.id}>
              {productLabel(p)} ({formatPEN(p.priceCents)})
            </option>
          ))}
        </select>
        <input aria-label="Precio nuevo" inputMode="decimal" placeholder={current ? formatPEN(current.priceCents) : 'Precio nuevo'} value={price} onChange={(e) => setPrice(e.target.value)} />
        <label>
          Desde <input type="date" aria-label="Desde qué día" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </label>
        <button type="submit" className="primary" disabled={!productId}>
          Programar
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <p className="muted">Ese día, al abrir la app, el precio cambia solo y queda en el historial de precios.</p>
      {pending.length > 0 && (
        <table>
          <tbody>
            {pending.map((s) => (
              <tr key={s.id}>
                <td>{name(s.productId)}</td>
                <td className="num">{formatPEN(s.priceCents)}</td>
                <td>desde el {s.startsOn}</td>
                <td>
                  <button type="button" onClick={() => void cancel(s)}>
                    Cancelar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {recent.length > 0 && (
        <table className="muted">
          <tbody>
            {recent.map((s) => (
              <tr key={s.id}>
                <td>{name(s.productId)}</td>
                <td className="num">{formatPEN(s.priceCents)}</td>
                <td>{s.startsOn}</td>
                <td title={s.reason}>{STATUS[s.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}
