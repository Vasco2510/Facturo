import { useEffect, useMemo, useState } from 'react';
import { customerSales, customerSummaries, nameProblem, searchCustomers, type CustomerSummary } from '../../domain/customers';
import { formatPEN } from '../../domain/money';
import type { Customer, Sale } from '../../domain/types';
import { repo } from '../../data';
import { CreditView } from './CreditView';
import { DEFAULT_LAPSED_DAYS, lapsedCustomers, lapsedDaysProblem, lapsedToCsv } from '../../domain/lapsedCustomers';
import { localDayKey } from '../../domain/closing';
import { downloadText } from '../../export/download';
import { EmptyState, PageHeader } from '../facturo';

const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
const docLabel = (c: Customer) => `${c.docType === 'CE' ? 'C.E.' : c.docType} ${c.docNumber}`;

/** Admin › Clientes: quién compra, cuánto lleva gastado y sus compras; y el fiado (bloque 58). */
export function CustomersView({ user }: { user: string }) {
  const [mode, setMode] = useState<'clientes' | 'fiado' | 'ausentes'>('clientes');
  return (
    <section className="customers-screen">
      <PageHeader title="Clientes y fiado" description="Quién compra, cuánto lleva, quién debe y quién dejó de venir." />
      <div className="tabs small" role="group" aria-label="Ver">
        {(
          [
            ['clientes', 'Clientes'],
            ['fiado', 'Fiado'],
            ['ausentes', 'Dejaron de venir'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className={mode === id ? 'selected' : ''} aria-pressed={mode === id} onClick={() => setMode(id)}>{label}</button>
        ))}
      </div>
      {mode === 'clientes' ? <CustomerList /> : mode === 'fiado' ? <CreditView user={user} /> : <LapsedList />}
    </section>
  );
}

function CustomerList() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const reload = () => Promise.all([repo.listCustomers(), repo.listSales(1_000_000)]).then(([c, s]) => {
    setCustomers(c);
    setSales(s);
    setLoaded(true);
  });
  useEffect(() => {
    void reload();
  }, []);

  const rows = useMemo(() => customerSummaries(customers, sales), [customers, sales]);
  const found = searchCustomers(rows, query);
  const known = useMemo(() => new Set(customers.map((c) => `${c.docType}:${c.docNumber}`)), [customers]);

  return (
    <section className="customers">
      {loaded && rows.length === 0 ? (
        // Bloque 211: el vacío dice de dónde salen los clientes (antes solo «todavía no hay»).
        <EmptyState
          title="Todavía no hay clientes"
          text="Aparecen solos cuando cobras una venta con el DNI, C.E. o RUC del cliente (en Cobrar › Cliente) o cuando le fías."
        />
      ) : (
        <>
          <input type="search" placeholder="DNI, C.E., RUC o nombre" aria-label="Buscar cliente" value={query} onChange={(e) => setQuery(e.target.value)} />
          {loaded && <p className="muted">{`${found.length} de ${rows.length} clientes.`}</p>}
        </>
      )}
      <ul className="customer-list">
        {found.slice(0, 200).map((r) => {
          const k = `${r.customer.docType}:${r.customer.docNumber}`;
          return (
            <li key={k}>
              <button type="button" className="row-button" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)}>
                <span>
                  <strong>{r.customer.name || 'Sin nombre'}</strong> <small className="muted">{docLabel(r.customer)}</small>
                </span>
                <span>
                  {r.salesCount} compra{r.salesCount === 1 ? '' : 's'} · {formatPEN(r.spentCents)}
                </span>
              </button>
              {open === k && <CustomerDetail key={r.customer.name ?? ''} row={r} known={known.has(k)} sales={customerSales(sales, r.customer)} onRenamed={reload} />}
            </li>
          );
        })}
      </ul>
      {found.length > 200 && <p className="muted">Se muestran los primeros 200; escribe más para filtrar.</p>}
    </section>
  );
}

function CustomerDetail({ row, known, sales, onRenamed }: { row: CustomerSummary; known: boolean; sales: Sale[]; onRenamed: () => void }) {
  const [name, setName] = useState(row.customer.name ?? '');
  const [msg, setMsg] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const inList = known; // un cliente que solo aparece en ventas viejas no tiene ficha que corregir

  async function save() {
    const err = nameProblem(name);
    if (err) return setMsg({ text: err, kind: 'error' });
    try {
      await repo.renameCustomer({ docType: row.customer.docType, docNumber: row.customer.docNumber, name });
      setMsg({ text: 'Nombre corregido. Los tickets ya emitidos mantienen el nombre original.', kind: 'ok' });
      onRenamed();
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), kind: 'error' });
    }
  }

  return (
    <div className="card customer-detail">
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="field">Nombre <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} disabled={!inList} /></label>
        <button type="submit" disabled={!inList || name.trim() === (row.customer.name ?? '')}>Guardar nombre</button>
      </form>
      {msg && <p className={msg.kind}>{msg.text}</p>}
      {row.lastAt && <p className="muted">Última compra: {when(row.lastAt)}{row.voidedCount > 0 ? ` · ${row.voidedCount} anulada${row.voidedCount === 1 ? '' : 's'}` : ''}</p>}
      <table>
        <thead>
          <tr><th>#</th><th>Fecha</th><th>Total</th><th>Estado</th></tr>
        </thead>
        <tbody>
          {sales.map((s) => {
            const refunded = (s.returns ?? []).reduce((a, r) => a + r.refundCents, 0);
            return (
              <tr key={s.id} className={s.status === 'voided' ? 'muted' : ''}>
                <td>{s.number}</td>
                <td>{when(s.createdAt)}</td>
                <td>{formatPEN(s.totalCents)}</td>
                <td>{s.status === 'voided' ? 'Anulada' : refunded > 0 ? `Devolución ${formatPEN(refunded)}` : 'Vigente'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Clientes que dejaron de venir (bloque 91): para saludarlos o entender por qué. */
function LapsedList() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [daysText, setDaysText] = useState(String(DEFAULT_LAPSED_DAYS));
  useEffect(() => {
    void Promise.all([repo.listCustomers(), repo.listSales(1_000_000)]).then(([c, s]) => {
      setCustomers(c);
      setSales(s);
    });
  }, []);
  const days = Number(daysText);
  const problem = lapsedDaysProblem(days);
  const today = localDayKey(new Date().toISOString());
  const rows = useMemo(() => (problem ? [] : lapsedCustomers(customerSummaries(customers, sales), today, days)), [customers, sales, today, days, problem]);
  return (
    <section className="customers">
      <div className="row wrap">
        <label className="field">
          Sin venir hace más de <input inputMode="numeric" size={4} value={daysText} onChange={(e) => setDaysText(e.target.value.trim())} /> días
        </label>
        <button type="button" disabled={!rows.length} onClick={() => downloadText(`clientes_ausentes_${days}d_${today}.csv`, lapsedToCsv(rows))}>
          Exportar CSV
        </button>
      </div>
      {problem && <p className="error">{problem}</p>}
      {!problem && (
        <p className="muted">
          {rows.length === 0
            ? 'Ningún cliente que haya comprado 2 o más veces lleva tanto sin venir.'
            : `${rows.length} cliente${rows.length === 1 ? '' : 's'} que compraron 2 o más veces no vuelven hace más de ${days} días; primero los que más gastaron.`}
        </p>
      )}
      <ul className="customer-list">
        {rows.slice(0, 200).map((r) => (
          <li key={`${r.customer.docType}:${r.customer.docNumber}`} className="row-button">
            <span>
              <strong>{r.customer.name || 'Sin nombre'}</strong> <small className="muted">{docLabel(r.customer)}</small>
            </span>
            <span>
              {r.salesCount} compras · {formatPEN(r.spentCents)} · hace {r.daysAway} días <small className="muted">({when(r.lastAt!)})</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
