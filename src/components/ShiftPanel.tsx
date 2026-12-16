import { useCallback, useEffect, useState } from 'react';
import { DENOMINATIONS, countSummary, countTotal, parseCount } from '../domain/cashCount';
import { formatPEN, parsePEN } from '../domain/money';
import { differenceLabel, shiftCash, type CashShift } from '../domain/shifts';
import type { Sale } from '../domain/types';
import type { CreditPayment } from '../domain/credit';
import { CASH_MOVE_SUGGESTIONS, type CashMove } from '../domain/cashMoves';
import { repo } from '../data';

const time = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });

/** Turno de caja: abrir con fondo, ver lo esperado en vivo y cerrar con el conteo. Queda en el historial. */
export function ShiftPanel({ user, sales }: { user: string; sales: Sale[] }) {
  const [creditPayments, setCreditPayments] = useState<CreditPayment[]>([]);
  const [cashMoves, setCashMoves] = useState<CashMove[]>([]);
  // Entradas y salidas de efectivo (bloque 65).
  const [moveDir, setMoveDir] = useState<'in' | 'out'>('out');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveReason, setMoveReason] = useState('');
  const [open, setOpen] = useState<CashShift | null>(null);
  const [history, setHistory] = useState<CashShift[]>([]);
  const [float, setFloat] = useState('');
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  // Conteo por billetes y monedas (bloque 55): al usarlo, su total es lo contado.
  const [byPiece, setByPiece] = useState(false);
  const [pieces, setPieces] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setOpen(await repo.getOpenShift());
    setHistory((await repo.listShifts(10)).filter((x) => x.closed));
    setCreditPayments(await repo.listCreditPayments());
    setCashMoves(await repo.listCashMoves());
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      setFloat('');
      setCounted('');
      setNote('');
      setPieces({});
      setByPiece(false);
      setMoveAmount('');
      setMoveReason('');
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const live = open ? shiftCash(sales, open.openingFloatCents, open.openedAt, new Date().toISOString() + '￿', creditPayments, cashMoves) : null;
  const shiftMoves = open ? cashMoves.filter((m) => m.shiftId === open.id) : [];
  const parsedPieces = byPiece ? parseCount(pieces) : null;
  const pieceError = parsedPieces && 'error' in parsedPieces ? parsedPieces.error : null;
  const pieceCount = parsedPieces && 'count' in parsedPieces ? parsedPieces.count : null;
  const countedCents = byPiece ? (pieceCount && Object.keys(pieceCount).length > 0 ? countTotal(pieceCount) : null) : counted ? parsePEN(counted) : null;
  const diff = live && countedCents != null ? countedCents - live.expectedCents : null;

  return (
    <div className="card inset shift">
      {!open ? (
        <>
          <strong>Turno de caja</strong>
          <p className="muted">No hay un turno abierto. Ábrelo con el sencillo que hay en la caja.</p>
          <div className="row wrap">
            <label className="field grow">Fondo inicial (S/) <input inputMode="decimal" placeholder="0.00" value={float} onChange={(e) => setFloat(e.target.value)} /></label>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => {
                const c = float ? parsePEN(float) : 0;
                if (c == null) return setError('Monto inválido');
                void run(() => repo.openShift({ openingFloatCents: c, user }));
              }}
            >
              Abrir turno
            </button>
          </div>
        </>
      ) : (
        <>
          <strong>Turno abierto por {open.openedBy} · {time(open.openedAt)}</strong>
          {live && (
            <p>
              Fondo {formatPEN(open.openingFloatCents)} + efectivo {formatPEN(live.cashInCents)}
              {live.creditCashCents ? ` + abonos de fiado ${formatPEN(live.creditCashCents)}` : ''}
              {live.movesInCents ? ` + entradas ${formatPEN(live.movesInCents)}` : ''}
              {live.cashRefundCents ? ` − reembolsos ${formatPEN(live.cashRefundCents)}` : ''}
              {live.movesOutCents ? ` − salidas ${formatPEN(live.movesOutCents)}` : ''} = debería haber <strong>{formatPEN(live.expectedCents)}</strong>
              <small className="muted"> ({live.salesCount} ventas)</small>
            </p>
          )}
          <details className="cash-moves">
            <summary>Entra o sale dinero sin ser venta{shiftMoves.length ? ` (${shiftMoves.length})` : ''}</summary>
            <div className="row wrap">
              <select aria-label="Entra o sale" value={moveDir} onChange={(e) => setMoveDir(e.target.value as 'in' | 'out')}>
                <option value="out">Sale</option>
                <option value="in">Entra</option>
              </select>
              <label className="field">Monto (S/) <input inputMode="decimal" placeholder="0.00" value={moveAmount} onChange={(e) => setMoveAmount(e.target.value)} /></label>
              <label className="field grow">
                Motivo <input list="cash-move-reasons" maxLength={120} value={moveReason} onChange={(e) => setMoveReason(e.target.value)} />
              </label>
              <datalist id="cash-move-reasons">
                {CASH_MOVE_SUGGESTIONS[moveDir].map((r) => <option key={r} value={r} />)}
              </datalist>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const c = parsePEN(moveAmount);
                  if (c == null || c <= 0) return setError('Monto inválido');
                  void run(() => repo.registerCashMove({ direction: moveDir, amountCents: c, reason: moveReason, user }));
                }}
              >
                Registrar
              </button>
            </div>
            {shiftMoves.length > 0 && (
              <ul className="plain">
                {shiftMoves.map((m) => (
                  <li key={m.id}>
                    {time(m.at)} · {m.direction === 'in' ? 'Entró' : 'Salió'} {formatPEN(m.amountCents)} · {m.reason} <small className="muted">({m.user})</small>
                  </li>
                ))}
              </ul>
            )}
          </details>
          <label className="check">
            <input type="checkbox" checked={byPiece} onChange={(e) => setByPiece(e.target.checked)} /> Contar por billetes y monedas
          </label>
          {byPiece && (
            <div className="cash-count">
              {DENOMINATIONS.map((d) => {
                const k = String(d.cents);
                const n = Number(pieces[k] || 0);
                return (
                  <label key={k} className="field">
                    <span>{d.kind === 'billete' ? 'Billete' : 'Moneda'} {formatPEN(d.cents)}</span>
                    <input
                      inputMode="numeric"
                      placeholder="0"
                      aria-label={`Cantidad de ${d.kind === 'billete' ? 'billetes' : 'monedas'} de ${formatPEN(d.cents)}`}
                      value={pieces[k] ?? ''}
                      onChange={(e) => setPieces({ ...pieces, [k]: e.target.value })}
                    />
                    {Number.isInteger(n) && n > 0 && <small className="muted">{formatPEN(n * d.cents)}</small>}
                  </label>
                );
              })}
            </div>
          )}
          {pieceError && <p className="error">{pieceError}</p>}
          <div className="row wrap">
            {byPiece ? (
              <p className="field grow">Contado en caja: <strong>{formatPEN(countedCents ?? 0)}</strong></p>
            ) : (
              <label className="field grow">Contado en caja (S/) <input inputMode="decimal" placeholder="0.00" value={counted} onChange={(e) => setCounted(e.target.value)} /></label>
            )}
            <label className="field grow">Nota (obligatoria si no cuadra) <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
          </div>
          {!byPiece && counted && countedCents == null && <p className="error">Monto inválido</p>}
          {diff != null && <p className={diff === 0 ? 'ok-text' : 'error'}>{differenceLabel(diff, formatPEN)}</p>}
          <div className="row end">
            <button
              type="button"
              className="primary"
              disabled={busy || countedCents == null}
              onClick={() => countedCents != null && confirm(`¿Cerrar el turno con ${formatPEN(countedCents)} contados?`) && void run(() => repo.closeShift({ countedCents, note, user, ...(pieceCount ? { count: pieceCount } : {}) }))}
            >
              Cerrar turno
            </button>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {history.length > 0 && (
        <details>
          <summary>Turnos anteriores ({history.length})</summary>
          <table>
            <thead><tr><th>Turno</th><th>Esperado</th><th>Contado</th><th>Diferencia</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id} className={h.closed!.differenceCents !== 0 ? 'warn' : ''}>
                  <td>
                    {time(h.openedAt)} → {time(h.closed!.at)}
                    <small className="muted"> · {h.openedBy}{h.closed!.by !== h.openedBy ? ` / ${h.closed!.by}` : ''} · {h.closed!.salesCount} ventas{h.closed!.note ? ` · ${h.closed!.note}` : ''}</small>
                    {h.closed!.count && <small className="muted block">Conteo: {countSummary(h.closed!.count)}</small>}
                  </td>
                  <td>{formatPEN(h.closed!.expectedCents)}</td>
                  <td>{formatPEN(h.closed!.countedCents)}</td>
                  <td>{differenceLabel(h.closed!.differenceCents, formatPEN)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
