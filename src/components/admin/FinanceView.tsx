import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { localDayKey } from '../../domain/closing';
import {
  autoFinanceEntries, FINANCE_ACCOUNT_LABEL, FINANCE_CATEGORIES, FINANCE_NOTE_MAX, FINANCE_RECEIPT_MAX, financeCategoryLabel, financeLedger,
  financeTotals, type FinanceAccount, type FinanceCategory, type FinanceKind, type LedgerEntry,
} from '../../domain/finance';
import {
  accountNet, categoriesFor, emptyFinanceForm, entryHistoryText, filterLedger, formFromEntry, inputFromForm, ledgerMonths, signedAmount,
  type FinanceForm, type LedgerFilter,
} from '../../domain/financeView';
import { formatPEN } from '../../domain/money';
import { useCan } from '../../session/SessionContext';
import { PageHeader } from '../facturo';

const monthLabel = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('es-PE', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Finanzas › Ingresos y gastos (bloque 131): el libro del mes con filtros y totales por categoría. Ventas, abonos y
 * compras entran solos; quien tiene «registrar finanzas» añade, corrige (se guarda el antes) y anula (nunca se borra).
 */
export function FinanceView({ user }: { user: string }) {
  const can = useCan();
  const canEdit = can('registrar_finanzas');
  const today = localDayKey(new Date().toISOString());
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<LedgerFilter>({ month: today.slice(0, 7), origin: 'todos' });

  const reload = async () => {
    try {
      const [entries, sales, creditPayments, purchaseDocs, supplierPayments] = await Promise.all([
        repo.listFinanceEntries(), repo.listSales(), repo.listCreditPayments(), repo.listPurchaseDocs(), repo.listSupplierPayments(),
      ]);
      setLedger(financeLedger(entries, autoFinanceEntries({ sales, creditPayments, purchaseDocs, supplierPayments })));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => void reload(), []);

  if (!ledger)
    return (
      <section className="finance">
        <PageHeader title="Ingresos y gastos" />
        <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error ?? 'Cargando…'}</p>
      </section>
    );

  const run = async (job: () => Promise<unknown>, ok: string) => {
    setError(null);
    try {
      await job();
      setNotice(ok);
      await reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  return (
    <FinanceReport
      ledger={ledger}
      filter={filter}
      onFilter={setFilter}
      months={ledgerMonths(ledger, today)}
      today={today}
      canEdit={canEdit}
      error={error}
      notice={notice}
      onSave={(form, id) => {
        const r = inputFromForm(form);
        if ('error' in r) {
          setError(r.error);
          return Promise.resolve(false);
        }
        return run(() => repo.saveFinanceEntry({ ...r.input, ...(id ? { id } : {}) }, user), id || form.source ? 'Registro corregido.' : 'Registro guardado.');
      }}
      onVoid={(id, reason) => run(() => repo.voidFinanceEntry({ id, reason, user }), 'Registro anulado.')}
    />
  );
}

/** Lo que se ve (separado para la prueba de humo). */
export function FinanceReport({
  ledger, filter, onFilter, months, today, canEdit, error = null, notice = null, onSave, onVoid,
}: {
  ledger: readonly LedgerEntry[];
  filter: LedgerFilter;
  onFilter: (f: LedgerFilter) => void;
  months: readonly string[];
  today: string;
  canEdit: boolean;
  error?: string | null;
  notice?: string | null;
  onSave: (form: FinanceForm, id?: string) => Promise<boolean>;
  onVoid: (id: string, reason: string) => Promise<boolean>;
}) {
  const [form, setForm] = useState<{ form: FinanceForm; id?: string } | null>(null);
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);
  const list = useMemo(() => filterLedger(ledger, filter), [ledger, filter]);
  const totals = useMemo(() => financeTotals(ledger, filter.month), [ledger, filter.month]);
  const net = accountNet(list);
  const set = (patch: Partial<LedgerFilter>) => onFilter({ ...filter, ...patch });

  return (
    <section className="finance">
      <PageHeader title="Ingresos y gastos" description="Ventas, abonos y compras entran solos. Lo demás (alquiler, sueldos, servicios…) se anota aquí." />

      <div className="row wrap finance-filters" role="group" aria-label="Filtros">
        <label>Mes{' '}
          <select value={filter.month} onChange={(e) => set({ month: e.target.value })}>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </label>
        <label>Tipo{' '}
          <select value={filter.kind ?? ''} onChange={(e) => set({ kind: (e.target.value || undefined) as FinanceKind | undefined })}>
            <option value="">Todos</option><option value="ingreso">Ingresos</option><option value="egreso">Egresos</option>
          </select>
        </label>
        <label>Categoría{' '}
          <select value={filter.category ?? ''} onChange={(e) => set({ category: (e.target.value || undefined) as FinanceCategory | undefined })}>
            <option value="">Todas</option>
            {FINANCE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label>Cuenta{' '}
          <select value={filter.account ?? ''} onChange={(e) => set({ account: (e.target.value || undefined) as FinanceAccount | undefined })}>
            <option value="">Caja y banco</option><option value="caja">Caja</option><option value="banco">Banco</option>
          </select>
        </label>
        <label>Origen{' '}
          <select value={filter.origin ?? 'todos'} onChange={(e) => set({ origin: e.target.value as LedgerFilter['origin'] })}>
            <option value="todos">Todo</option><option value="manual">Anotado a mano</option><option value="auto">Entró solo</option>
          </select>
        </label>
        <label className="row"><input type="checkbox" checked={!!filter.showVoided} onChange={(e) => set({ showVoided: e.target.checked })} /> Ver anulados</label>
      </div>

      <section className="card finance-totals" aria-label="Totales del mes">
        <h2>Totales de {monthLabel(filter.month)}</h2>
        <p>Ingresos <strong>{formatPEN(totals.inCents)}</strong> · Egresos <strong>{formatPEN(totals.outCents)}</strong> · Neto <strong>{formatPEN(totals.netCents)}</strong></p>
        {totals.byCategory.length > 0 && (
          <table>
            <thead><tr><th scope="col">Categoría</th><th scope="col">Ingresos</th><th scope="col">Egresos</th></tr></thead>
            <tbody>
              {totals.byCategory.map((c) => (
                <tr key={c.category}><td>{financeCategoryLabel(c.category)}</td><td>{c.inCents ? formatPEN(c.inCents) : '—'}</td><td>{c.outCents ? formatPEN(c.outCents) : '—'}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {canEdit && !form && (
        <div className="row"><button type="button" className="primary" onClick={() => setForm({ form: emptyFinanceForm(today) })}>Añadir registro</button></div>
      )}
      {form && <FinanceEntryForm value={form.form} onChange={(f) => setForm({ ...form, form: f })} editing={!!form.id || !!form.form.source} onCancel={() => setForm(null)} onSave={async () => { if (await onSave(form.form, form.id)) setForm(null); }} />}
      {error && <p className="error" role="alert">{error}</p>}
      {notice && !error && <p className="ok" role="status">{notice}</p>}

      <h2>Registros</h2>
      {!list.length ? (
        <p className="muted">No hay registros con estos filtros.</p>
      ) : (
        <>
          <p className="muted">Caja {formatPEN(net.caja)} · Banco {formatPEN(net.banco)} (lo que se ve en la lista)</p>
          <ul className="finance-list">
            {list.map((e) => {
              const voided = !e.auto && e.status === 'anulado';
              const history = e.auto ? null : entryHistoryText(e);
              return (
                <li key={e.id} className={`card${voided ? ' voided' : ''}`}>
                  <div className="row wrap finance-line">
                    <span>{e.day.slice(8)}/{e.day.slice(5, 7)}</span>
                    <strong>{financeCategoryLabel(e.category)}</strong>
                    <span className="muted">{FINANCE_ACCOUNT_LABEL[e.account]}</span>
                    <strong className={e.kind === 'ingreso' ? 'finance-in' : 'finance-out'}>{voided ? <s>{signedAmount(e)}</s> : signedAmount(e)}</strong>
                  </div>
                  <p className="muted">
                    {e.auto ? `Entró solo: ${e.origin}` : [e.note, e.receipt && `Comprobante ${e.receipt}`, `por ${e.user}`].filter(Boolean).join(' · ')}
                  </p>
                  {history && <p className="muted">{history}</p>}
                  {canEdit && !voided && (
                    voiding?.id === e.id ? (
                      <div className="row wrap">
                        <input aria-label="Motivo de la anulación" value={voiding.reason} maxLength={FINANCE_NOTE_MAX} onChange={(ev) => setVoiding({ id: e.id, reason: ev.target.value })} />
                        <button type="button" className="danger" onClick={async () => { if (await onVoid(e.id, voiding.reason)) setVoiding(null); }}>Anular</button>
                        <button type="button" onClick={() => setVoiding(null)}>Cancelar</button>
                      </div>
                    ) : (
                      <div className="row">
                        <button type="button" onClick={() => setForm({ form: formFromEntry(e), ...(e.auto ? {} : { id: e.id }) })}>Corregir</button>
                        {!e.auto && <button type="button" onClick={() => setVoiding({ id: e.id, reason: '' })}>Anular</button>}
                      </div>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function FinanceEntryForm({ value: f, onChange, onSave, onCancel, editing }: { value: FinanceForm; onChange: (f: FinanceForm) => void; onSave: () => void; onCancel: () => void; editing: boolean }) {
  const set = (patch: Partial<FinanceForm>) => onChange({ ...f, ...patch });
  const cats = categoriesFor(f.kind);
  return (
    <form className="card finance-form" aria-label={editing ? 'Corregir registro' : 'Nuevo registro'} onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <h2>{editing ? 'Corregir registro' : 'Nuevo registro'}</h2>
      {f.source && <p className="muted">Entró solo: al guardar queda como registro anotado a mano en su lugar.</p>}
      <div className="row wrap">
        <label>Fecha <input type="date" value={f.day} onChange={(e) => set({ day: e.target.value })} required /></label>
        <label>Tipo{' '}
          <select value={f.kind} onChange={(e) => { const kind = e.target.value as FinanceKind; set({ kind, category: categoriesFor(kind).some((c) => c.id === f.category) ? f.category : '' }); }}>
            <option value="egreso">Egreso (sale dinero)</option><option value="ingreso">Ingreso (entra dinero)</option>
          </select>
        </label>
        <label>Categoría{' '}
          <select value={f.category} onChange={(e) => set({ category: e.target.value as FinanceCategory })} required>
            <option value="">Elige…</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label>Monto S/ <input inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="0.00" required /></label>
        <label>Cuenta{' '}
          <select value={f.account} onChange={(e) => set({ account: e.target.value as FinanceAccount })}>
            <option value="caja">Caja</option><option value="banco">Banco</option>
          </select>
        </label>
      </div>
      <div className="row wrap">
        <label>Nota <input value={f.note} maxLength={FINANCE_NOTE_MAX} onChange={(e) => set({ note: e.target.value })} /></label>
        <label>Comprobante <input value={f.receipt} maxLength={FINANCE_RECEIPT_MAX} onChange={(e) => set({ receipt: e.target.value })} placeholder="Recibo, factura…" /></label>
      </div>
      <div className="row">
        <button type="submit" className="primary">Guardar</button>
        <button type="button" onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}
