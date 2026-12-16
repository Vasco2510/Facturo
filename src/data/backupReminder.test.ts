import { describe, expect, it } from 'vitest';
import { backupReminder, LAST_BACKUP_KEY, markBackupDone, readLastBackup, reminderText } from './backupReminder';

const now = new Date('2026-12-16T15:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

describe('aviso de respaldo', () => {
  it('no avisa si todavía no hay ventas', () => {
    expect(backupReminder(null, 0, now)).toEqual({ kind: 'ok' });
  });
  it('avisa si nunca se descargó uno, o si la fecha guardada no sirve', () => {
    expect(backupReminder(null, 3, now)).toEqual({ kind: 'never' });
    expect(backupReminder('basura', 3, now)).toEqual({ kind: 'never' });
    expect(reminderText({ kind: 'never' })).toMatch(/Todavía no/);
  });
  it('avisa pasados 7 días, no antes', () => {
    expect(backupReminder(ago(7), 3, now)).toEqual({ kind: 'ok' });
    expect(backupReminder(ago(8), 3, now)).toEqual({ kind: 'old', days: 8 });
    expect(reminderText({ kind: 'old', days: 8 })).toContain('8 días');
    expect(reminderText({ kind: 'ok' })).toBeNull();
  });
  it('guarda y lee la fecha del último respaldo', () => {
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(readLastBackup(storage)).toBeNull();
    markBackupDone(now, storage);
    expect(m.get(LAST_BACKUP_KEY)).toBe(now.toISOString());
    expect(backupReminder(readLastBackup(storage), 1, now)).toEqual({ kind: 'ok' });
  });
});
