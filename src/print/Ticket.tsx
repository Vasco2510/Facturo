import type { TicketModel } from '../domain/ticket';

/** Ticket de 80 mm. Se ve igual en la vista previa y en la impresora térmica. */
export function Ticket({ t }: { t: TicketModel }) {
  return (
    <div className="ticket">
      {t.logo && <img className="ticket-logo" src={t.logo} alt="" />}
      {t.header.map((h, i) => (
        <div key={i} className={i === 0 ? 'ticket-name' : 'center'}>{h}</div>
      ))}
      <hr />
      <div className="center strong">{t.title}</div>
      {t.meta.map((m) => <div key={m}>{m}</div>)}
      <hr />
      {t.lines.map((l, i) => (
        <div key={i} className="ticket-line">
          <div>{l.qty} × {l.name}</div>
          <div className="ticket-row"><span>{l.unit} c/u</span><span>{l.total}</span></div>
          {l.discount && <div className="pre">  {l.discount}</div>}
        </div>
      ))}
      {t.lines.length > 0 && <hr />}
      {t.totals.map((x) => (
        <div key={x.label} className={x.strong ? 'ticket-row strong big' : 'ticket-row'}><span>{x.label}</span><span>{x.value}</span></div>
      ))}
      <hr />
      {t.payments.map((p, i) => <div key={i} className="pre">{p}</div>)}
      {t.notes.map((n) => <div key={n} className="center strong">{n}</div>)}
      <hr />
      {t.footer.map((f, i) => <div key={i} className="center">{f}</div>)}
    </div>
  );
}
