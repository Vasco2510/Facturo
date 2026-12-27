import { PageHeader } from '../facturo';
import { useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { backend, cloudUploader, dataUsage, flushData, localRepo, storageInfo } from '../../data';
import { useSubject } from '../../session/SessionContext';
import { CloudUploadView } from './CloudUploadView';
import { MIGRATED_KEYS } from '../../data/idbStore';
import type { State } from '../../data/localRepository';
import { makeBackup, readBackup } from '../../data/backup';
import { mergeSummary } from '../../data/merge';
import { markBackupDone, readLastBackup } from '../../data/backupReminder';
import { formatMB, storageUsage, usageText } from '../../data/storageUsage';
import { downloadText } from '../../export/download';

/** Admin › Respaldo: descargar todo a un archivo y restaurarlo en este u otro equipo. */
export function BackupView() {
  const subject = useSubject();
  const [message, setMessage] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const [canUndo, setCanUndo] = useState(() => localRepo.hasUndo());
  const [last, setLast] = useState(() => readLastBackup());
  const [, refresh] = useState(0);
  const used = dataUsage();
  const info = storageInfo();
  const usage = storageUsage(used.total, used.stateChars, localRepo.exportState().sales.length, used.limit);
  const undoChars = used.undoChars;
  const [leftoverDone, setLeftoverDone] = useState(false);
  const leftover = info.leftover && !leftoverDone ? localStorage.getItem(MIGRATED_KEYS[0]) : null;
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const warning = usageText(usage);

  function download() {
    const file = makeBackup(localRepo.exportState(), new Date(), localRepo.exportPhotos(), localRepo.exportPurchasePhotos());
    downloadText(`respaldo-caja_${localDayKey(file.exportedAt)}.json`, JSON.stringify(file, null, 1), 'application/json');
    markBackupDone(new Date(file.exportedAt));
    setLast(readLastBackup());
    setMessage({ text: 'Respaldo descargado.', kind: 'ok' });
  }

  async function restore(file: File) {
    setMessage(null);
    const current = localRepo.exportState();
    const res = readBackup(await file.text(), current.adminPinHash, current.users);
    if ('error' in res) return setMessage({ text: res.error, kind: 'error' });
    if (!confirm(`Restaurar ${res.summary}?\n\nEsto REEMPLAZA todos los datos de este equipo (productos, ventas, kardex y configuración). El PIN de Admin y los PIN de los usuarios no cambian.`)) return;
    const undo = localRepo.replaceState(res.state);
    localRepo.importPhotos(res.photos);
    localRepo.importPurchasePhotos(res.purchasePhotos);
    localStorage.removeItem('pos-app/cart');
    setCanUndo(undo);
    if (!(await saved())) return;
    alert(undo ? 'Listo. Se recargará la app. Si te equivocaste, puedes deshacer desde esta misma pantalla.' : 'Listo, pero no hubo espacio para guardar una copia de lo anterior: no se podrá deshacer. Se recargará la app.');
    location.reload();
  }

  /** Con IndexedDB la escritura termina un instante después: hay que esperarla antes de recargar. */
  async function saved(): Promise<boolean> {
    try {
      await flushData();
      return true;
    } catch {
      setMessage({ text: 'No se pudo guardar en este navegador. No recargues la página; descarga un respaldo e inténtalo de nuevo.', kind: 'error' });
      return false;
    }
  }

  async function undo() {
    if (!confirm('¿Volver a los datos que había antes de la última restauración?')) return;
    localRepo.undoRestore();
    if (await saved()) location.reload();
  }

  function downloadLeftover() {
    if (!leftover) return;
    const file = makeBackup(JSON.parse(leftover) as State);
    downloadText(`datos-aparte_${localDayKey(file.exportedAt)}.json`, JSON.stringify(file, null, 1), 'application/json');
  }

  /** Une los datos aparte (o de otro equipo) a los de ahora, sin duplicar. */
  async function mergeIn(state: State, what: string): Promise<boolean> {
    if (!confirm(`¿Unir ${what} a los datos de ahora?\n\nSe agregan las ventas, movimientos de stock y clientes que falten (sin duplicar). Las ventas unidas reciben número nuevo y guardan el original. Antes de seguir, conviene descargar un respaldo.`)) return false;
    try {
      const report = localRepo.mergeState(state);
      if (!(await saved())) return false;
      setMessage({ text: mergeSummary(report), kind: 'ok' });
      refresh((n) => n + 1);
      return true;
    } catch (e) {
      setMessage({ text: `No se pudo unir: ${(e as Error).message}`, kind: 'error' });
      return false;
    }
  }

  async function mergeLeftover() {
    if (!leftover) return;
    let state: State;
    try {
      state = JSON.parse(leftover) as State;
    } catch {
      return setMessage({ text: 'Los datos aparte están dañados: no se pueden unir. Descárgalos y avisa al administrador.', kind: 'error' });
    }
    if (await mergeIn(state, 'las ventas guardadas aparte')) {
      // Recién con lo unido ya guardado se borra la copia aparte.
      localStorage.removeItem(MIGRATED_KEYS[0]);
      setLeftoverDone(true);
    }
  }

  async function mergeFile(file: File) {
    setMessage(null);
    const res = readBackup(await file.text(), localRepo.exportState().adminPinHash);
    if ('error' in res) return setMessage({ text: res.error, kind: 'error' });
    await mergeIn(res.state, `el respaldo de ${res.summary}`);
  }

  async function askPersist() {
    const ok = (await navigator.storage?.persist?.()) ?? false;
    setPersisted(ok);
  }

  return (
    <section className="card backup">
      <PageHeader title="Respaldo" />
      <p>Los datos viven solo en este navegador. Descarga un respaldo seguido (por ejemplo, al cerrar caja) y guárdalo fuera del equipo.</p>
      <p className="warn-text">El archivo incluye datos de clientes (DNI y nombres), las fotos de productos y las de los comprobantes de compra: guárdalo en un lugar privado. No incluye el PIN de Admin.</p>
      <p className="muted">
        {last && Number.isFinite(Date.parse(last))
          ? `Último respaldo descargado en este equipo: ${new Date(last).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' })}.`
          : 'Todavía no se descargó ningún respaldo en este equipo.'}
      </p>
      <div className="row end">
        <button type="button" className="primary" onClick={download}>Descargar respaldo</button>
      </div>

      <h3>Espacio en este navegador</h3>
      <p className="muted">
        {info.kind === 'indexeddb'
          ? `Los datos se guardan en la base del navegador (IndexedDB)${info.migrated ? ': se pasaron desde el almacenamiento anterior al abrir la app' : ''}.`
          : `Los datos se guardan en el almacenamiento simple del navegador (localStorage, unos 5 MB).${info.fallbackReason ? ` ${info.fallbackReason}` : ''}`}
      </p>
      <p>
        <meter min={0} max={1} low={0.8} high={0.95} optimum={0.2} value={Math.min(1, usage.ratio)} aria-label="Espacio usado" /> {formatMB(usage.usedChars)} de unos {formatMB(usage.limitChars)} ({Math.round(usage.ratio * 100)} %).
        {' '}Caben unas {usage.salesLeft.toLocaleString('es-PE')} ventas más.
      </p>
      {warning && <p className="warn-text">{warning}</p>}
      {undoChars > 0 && (
        <p>
          La copia para deshacer la última restauración ocupa {formatMB(undoChars)}.{' '}
          <button type="button" onClick={() => {
            if (!confirm('¿Borrar la copia? Ya no se podrá deshacer la última restauración.')) return;
            localRepo.discardUndo();
            setCanUndo(false);
            refresh((n) => n + 1);
          }}>Borrar la copia</button>
        </p>
      )}
      {info.kind === 'indexeddb' ? (
        <p className="muted">
          Si el disco del equipo se llena, el navegador podría borrar datos de sitios.{' '}
          {persisted === null ? (
            <button type="button" onClick={() => void askPersist()}>Pedir que no los borre</button>
          ) : persisted ? 'El navegador aceptó no borrarlos.' : 'El navegador no lo aceptó; en una app instalada suele aceptarlo. Descarga respaldos seguido.'}
        </p>
      ) : (
        <p className="muted">El navegador guarda solo unos 5 MB por sitio. Para guardar años de ventas hace falta la base en la nube.</p>
      )}
      {leftover && (
        <p className="warn-text">
          Quedaron ventas guardadas aparte, de una vez que la base del navegador no abrió.{' '}
          <button type="button" onClick={downloadLeftover}>Descargar esos datos</button>{' '}
          <button type="button" onClick={() => void mergeLeftover()}>Unirlos a los de ahora</button>
        </p>
      )}

      <h3>Restaurar</h3>
      <label className="button-like">
        Elegir archivo de respaldo…
        <input
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void restore(f);
          }}
        />
      </label>
      <h3>Unir ventas de otro equipo</h3>
      <p className="muted">Si se vendió en otro equipo o navegador sin conexión, descarga su respaldo allí y únelo aquí: se agregan las ventas y movimientos que falten, sin borrar nada de este equipo.</p>
      <label className="button-like">
        Elegir respaldo para unir…
        <input
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void mergeFile(f);
          }}
        />
      </label>
      {canUndo && (
        <p>
          <button type="button" onClick={undo}>Deshacer la última restauración</button>
        </p>
      )}
      {backend.kind === 'supabase' && (
        <CloudUploadView
          port={cloudUploader()}
          isOwner={subject.role === 'owner'}
          localSource={() => ({ ...localRepo.exportState(), photos: localRepo.exportPhotos(), purchasePhotos: localRepo.exportPurchasePhotos() })}
        />
      )}
      {message && <p className={message.kind === 'error' ? 'error' : 'ok'}>{message.text}</p>}
    </section>
  );
}
