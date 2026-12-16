/**
 * Aviso de respaldo. La fecha del último respaldo descargado se guarda por equipo,
 * en una clave aparte del estado, para que restaurar un respaldo no la borre ni la cambie.
 */
export const LAST_BACKUP_KEY = 'pos-app/last-backup';
export const BACKUP_MAX_DAYS = 7;

export type BackupReminder = { kind: 'ok' } | { kind: 'never' } | { kind: 'old'; days: number };

/** Sin ventas no hay nada que perder todavía, así que no se avisa. */
export function backupReminder(lastIso: string | null, salesCount: number, now: Date = new Date()): BackupReminder {
  if (salesCount === 0) return { kind: 'ok' };
  const t = lastIso ? Date.parse(lastIso) : NaN;
  if (!Number.isFinite(t)) return { kind: 'never' };
  const days = Math.floor((now.getTime() - t) / 86_400_000);
  return days > BACKUP_MAX_DAYS ? { kind: 'old', days } : { kind: 'ok' };
}

export function reminderText(r: BackupReminder): string | null {
  if (r.kind === 'never') return 'Todavía no descargaste ningún respaldo. Si se borran los datos del navegador, se pierden las ventas.';
  if (r.kind === 'old') return `El último respaldo es de hace ${r.days} días. Conviene descargar uno nuevo.`;
  return null;
}

type KV = Pick<Storage, 'getItem' | 'setItem'>;

export function readLastBackup(storage: KV = localStorage): string | null {
  try {
    return storage.getItem(LAST_BACKUP_KEY);
  } catch {
    return null;
  }
}

export function markBackupDone(now: Date = new Date(), storage: KV = localStorage) {
  try {
    storage.setItem(LAST_BACKUP_KEY, now.toISOString());
  } catch {
    // Sin espacio: el respaldo se descargó igual; solo no se recuerda la fecha.
  }
}
