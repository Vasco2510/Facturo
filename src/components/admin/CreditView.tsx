import { useEffect, useState } from 'react';
import { DEBT_AGE_FILTERS, creditToCsv, debtAgeDays, type CreditAccount, type CreditPayment, type StatementEntry } from '../../domain/credit';
import { localDayKey } from '../../domain/closing';
import { formatPEN, parsePEN } from '../../domain/money';
import { PAYMENT_METHODS } from '../../domain/payment';
import type { PaymentMethod } from '../../domain/types';
import { downloadText } from '../../export/download';
import { repo } from '../../data';
import { printCreditReceipt } from '../../print/printCreditReceipt';
import { useSettings } from '../../settings/SettingsContext';
import { EmptyState, StatCard } from '../facturo';
import { Ico } from '../Ico';

const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
const keyOf = (a: { docType: string; docNumber: string }) => `${a.docType}:${a.docNumber}`;

/** Admin › Clientes › Fiado (bloque 58): quién debe y cuánto, abonos, tope y estado de cuenta. */
export function CreditView({ user }: { user: string }) {
  const [accounts, setAccounts] = useState<CreditAccount[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  // Antigüedad (bloque 61): filtro por días de la deuda más vieja y orden.
  const [minDays, setMinDays] = useState(0);
  const [byAge, setByAge] = useState(false);
  const today = localDayKey(new Date().toISOString());
  const age = (a: CreditAccount) => debtAgeDays(a, today, localDayKey);

  const reload = () => repo.listCreditAccounts().then(setAccounts);
  useEffect(() => {
    void reload();
  }, []);

  if (!accounts) return <p className="muted" role="status">Cargando…</p>;
  const owing = accounts.filter((a) => a.balanceCents !== 0);
  const shown = (all ? accounts : owing)
    .filter((a) => !minDays || (age(a) ?? -1) > minDays)
    .sort((x, y) => (byAge ? (age(y) ?? -1) - (age(x) ?? -1) : 0));
  const totalOwed = owing.reduce((t, a) => t + Math.max(a.balanceCents, 0), 0);

  return (
    <section className="credit">
      {accounts.length === 0 ? (
        // Bloque 211: sin cuentas, qué hacer para fiar en vez de filtros vacíos.
        <EmptyState title="Nadie fía todavía" text="Para fiar, cobra con el medio «Fiado» en la Caja. Aquí verás quién debe, desde cuándo, sus abonos y su tope." />
      ) : (
      <>
      <div className="stat-cards">
        <StatCard label="Por cobrar" value={formatPEN(totalOwed)} hint={owing.length === 0 ? 'Nadie debe nada' : `${owing.length} cliente${owing.length === 1 ? '' : 's'}`} />
      </div>
      <div className="row wrap">
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Mostrar también a quien ya pagó o tiene tope</label>
        <label className="field">Deuda con más de
          <select value={minDays} onChange={(e) => setMinDays(Number(e.target.value))}>
            <option value={0}>cualquier antigüedad</option>
            {DEBT_AGE_FILTERS.map((d) => <option key={d} value={d}>{d} días</option>)}
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={byAge} onChange={(e) => setByAge(e.target.checked)} /> Ordenar por antigüedad</label>
        <button type="button" disabled={!accounts.length} onClick={() => downloadText(`fiado_${today}.csv`, creditToCsv(accounts, today, localDayKey))}>Exportar CSV</button>
      </div>
      <p className="muted">Para fiar, cobra con el medio “Fiado” en la caja. El tope se pone aquí, en la ficha de cada cliente.</p>
      <ul className="customer-list">
        {shown.map((a) => {
          const k = keyOf(a);
          return (
            <li key={k}>
              <button type="button" className="row-button" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)}>
                <span><strong>{a.name || 'Sin nombre'}</strong> <small className="muted">{a.docType} {a.docNumber}</small></span>
                <span className={a.balanceCents > 0 ? '' : 'muted'}>
                  {a.balanceCents > 0 ? `Debe ${formatPEN(a.balanceCents)}` : a.balanceCents < 0 ? `A favor ${formatPEN(-a.balanceCents)}` : 'Al día'}
                  {a.limitCents != null ? ` · tope ${formatPEN(a.limitCents)}` : ''}
                  {age(a) != null ? ` · desde hace ${age(a)} día${age(a) === 1 ? '' : 's'}` : ''}
                </span>
              </button>
              {open === k && <AccountDetail account={a} user={user} onChange={reload} />}
            </li>
          );
        })}
      </ul>
      {minDays > 0 && shown.length === 0 && <p className="muted">Nadie tiene deuda con más de {minDays} días.</p>}
      </>
      )}
    </section>
  );
}

function AccountDetail({ account, user, onChange }: { account: CreditAccount; user: string; onChange: () => Promise<unknown> }) {
  const [entries, setEntries] = useState<StatementEntry[]>([]);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('efectivo');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [limit, setLimit] = useState(account.limitCents != null ? (account.limitCents / 100).toFixed(2) : '');
  const [msg, setMsg] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ p: CreditPayment; after: number } | null>(null);
  const { settings } = useSettings();

  const load = () => repo.creditStatement(account.docType, account.docNumber).then(setEntries);
  useEffect(() => {
    void load();
  }, [account.docType, account.docNumber, account.balanceCents]);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg({ text: ok, kind: 'ok' });
      await onChange();
      await load();
      return true;
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), kind: 'error' });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    const cents = parsePEN(amount);
    if (cents == null || cents <= 0) return setMsg({ text: 'Monto del abono inválido', kind: 'error' });
    setLast(null);
    const done = await run(
      async () => {
        const p = await repo.registerCreditPayment({ docType: account.docType, docNumber: account.docNumber, amountCents: cents, method, reference, note, user });
        setLast({ p, after: account.balanceCents - cents });
      },
      `Abono de ${formatPEN(cents)} registrado${method === 'efectivo' ? '. El efectivo entra al turno abierto.' : '.'}`,
    );
    if (done) {
      setAmount('');
      setReference('');
      setNote('');
    }
  }

  async function saveLimit() {
    const cents = limit.trim() ? parsePEN(limit) : null;
    if (limit.trim() && cents == null) return setMsg({ text: 'Tope inválido', kind: 'error' });
    await run(() => repo.setCreditLimit({ docType: account.docType, docNumber: account.docNumber, limitCents: cents, user }), cents == null ? 'Sin tope de fiado.' : `Tope de fiado: ${formatPEN(cents)}.`);
  }

  const needsRef = PAYMENT_METHODS.find((m) => m.id === method)?.needsReference;
  return (
    <div className="card customer-detail">
      {account.balanceCents > 0 && (
        <form className="row wrap" onSubmit={(e) => { e.preventDefault(); void pay(); }}>
          <label className="field">Abono (S/) <input inputMode="decimal" placeholder={(account.balanceCents / 100).toFixed(2)} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="field">Medio
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.filter((m) => m.id !== 'fiado').map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
          {needsRef && <label className="field">Operación <input value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} /></label>}
          <label className="field grow">Nota <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
          <button type="button" onClick={() => setAmount((account.balanceCents / 100).toFixed(2))}>Todo</button>
          <button type="submit" className="primary" disabled={busy}>Registrar abono</button>
        </form>
      )}
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); void saveLimit(); }}>
        <label className="field">Tope de fiado (S/) <input inputMode="decimal" placeholder="Sin tope" value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
        <button type="submit" disabled={busy}>Guardar tope</button>
      </form>
      {msg && <p className={msg.kind}>{msg.text}</p>}
      {last && (
        <button type="button" onClick={() => printCreditReceipt(last.p, account, last.after, settings)}><Ico name="imprimir" /> Imprimir comprobante del abono</button>
      )}
      <table>
        <thead>
          <tr><th>Fecha</th><th>Detalle</th><th>Cargo</th><th>Abono</th><th>Saldo</th></tr>
        </thead>
        <tbody>
          {entries.map((e, i) => (
            <tr key={i}>
              <td>{when(e.at)}</td>
              <td>{e.detail}</td>
              <td>{e.chargeCents ? formatPEN(e.chargeCents) : ''}</td>
              <td>{e.creditCents ? formatPEN(e.creditCents) : ''}</td>
              <td>{formatPEN(e.balanceCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {entries.length === 0 && <p className="muted">Sin movimientos de fiado.</p>}
    </div>
  );
}
