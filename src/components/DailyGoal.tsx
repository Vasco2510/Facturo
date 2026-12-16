import { useEffect, useState } from 'react';
import { dailySummary, localDayKey } from '../domain/closing';
import { goalProgress, goalText } from '../domain/dailyGoal';
import { repo } from '../data';

/** Barra de la meta del día (bloque 73). No se muestra si no hay meta. */
export function DailyGoal({ goalCents, refreshKey, day }: { goalCents: number | null; refreshKey?: unknown; day?: string }) {
  const [net, setNet] = useState<number | null>(null);
  const today = day ?? localDayKey(new Date().toISOString());
  useEffect(() => {
    if (goalCents == null) return;
    let alive = true;
    repo.listSales(1_000_000).then((sales) => {
      if (alive) setNet(dailySummary(sales, today).netCents);
    });
    return () => {
      alive = false;
    };
  }, [goalCents, refreshKey, today]);
  const g = net == null ? null : goalProgress(net, goalCents);
  if (!g) return null;
  return (
    <div className="daily-goal" role="status">
      <small className={g.reached ? 'ok' : 'muted'}>{goalText(g)}</small>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--border-soft)', overflow: 'hidden' }}>
        <div style={{ width: `${g.barPct}%`, height: '100%', background: 'var(--accent)' }} />
      </div>
    </div>
  );
}
