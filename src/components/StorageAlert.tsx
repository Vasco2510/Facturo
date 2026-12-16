import { useEffect, useState } from 'react';
import { idbStore, storageInfo } from '../data';

/**
 * Avisos de almacenamiento que no pueden esperar (bloque 44):
 * - una escritura en IndexedDB falló (lo último solo está en memoria hasta que se guarde);
 * - los datos viven en IndexedDB pero esta vez no abrió (lo nuevo queda aparte en localStorage).
 * También pide confirmar antes de cerrar la pestaña si queda algo sin guardar.
 */
export function StorageAlert() {
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const info = storageInfo();

  useEffect(() => {
    const store = idbStore();
    if (!store) return;
    const off = store.onError(() => setFailed(true));
    const onUnload = (e: BeforeUnloadEvent) => {
      if (store.busy || store.lastError) e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      off();
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);

  async function retry() {
    const store = idbStore();
    if (!store) return;
    setRetrying(true);
    try {
      await store.retry();
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setRetrying(false);
    }
  }

  if (failed)
    return (
      <div className="storage-alert" role="alert">
        No se pudo guardar el último cambio en este navegador. No cierres la página.{' '}
        <button type="button" onClick={() => void retry()} disabled={retrying}>
          {retrying ? 'Guardando…' : 'Reintentar guardar'}
        </button>
      </div>
    );
  if (info.dataElsewhere)
    return (
      <div className="storage-alert" role="alert">
        No se pudo abrir la base de datos de este navegador: no se ven las ventas anteriores y lo que se venda ahora queda aparte. Recarga la página; si sigue igual, avisa al administrador.
      </div>
    );
  return null;
}
