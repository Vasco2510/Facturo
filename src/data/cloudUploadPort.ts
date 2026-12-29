/**
 * La carga del bloque 177 contra la nube real: `import_history` (migración 0027) para las filas y `SupabaseRepository`
 * para la configuración y las fotos. La lógica de la carga (orden, tandas, resumen) está en `cloudUpload.ts`.
 */
import { normalizePurchasePhoto } from '../domain/purchaseDocs';
import type { Settings } from '../domain/settings';
import { must, type CloudDb, type CloudRow } from './cloudDb';
import type { ImportKind, ImportResult, UploadPort } from './cloudUpload';
import { PosError } from './repository';
import { purchasePhotoPath, PURCHASE_PHOTO_BUCKET, type SupabaseRepository } from './supabaseRepository';

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** La respuesta de `import_history`, con su forma revisada. */
export function parseImportResult(data: unknown): ImportResult {
  if (!isObj(data)) throw new PosError('La nube respondió algo inesperado al subir los datos. ¿Falta aplicar la migración 0027?');
  const mapped: Record<string, string> = {};
  if (isObj(data.mapped)) for (const [k, v] of Object.entries(data.mapped)) if (typeof v === 'string') mapped[k] = v;
  const errors = (Array.isArray(data.errors) ? data.errors : []).filter(isObj).map((e) => ({ id: String(e.id ?? '?'), message: String(e.message ?? 'Error') }));
  return { uploaded: Number(data.uploaded) || 0, skipped: Number(data.skipped) || 0, mapped, errors };
}

export function makeCloudUploadPort(getDb: () => Promise<CloudDb>, repo: SupabaseRepository, opts: { now?: () => Date; rand?: () => string } = {}): UploadPort {
  const now = opts.now ?? (() => new Date());
  const rand = opts.rand ?? (() => Math.random().toString(36).slice(2, 10));
  const rpc = async (kind: ImportKind, rows: CloudRow[]): Promise<ImportResult> => parseImportResult(must(await (await getDb()).rpc('import_history', { p_kind: kind, p_rows: rows })));
  return {
    importRows: rpc,
    async saveSettings(settings: Settings) {
      await repo.saveSettings(settings, undefined, { reason: 'importada' });
    },
    async setQuickKeys(keys) {
      must(await (await getDb()).rpc('save_settings', { p_settings: { quick_keys: keys } }));
    },
    async productPhoto(productId, dataUrl) {
      if (await repo.getProductPhoto(productId)) return 'skipped';
      await repo.setProductPhoto(productId, dataUrl, '');
      return 'uploaded';
    },
    async purchasePhoto(docId, dataUrl) {
      const db = await getDb();
      const [row] = must(await db.select('purchase_docs', { eq: { id: docId }, limit: 1 })) ?? [];
      if (!row) throw new PosError('El comprobante todavía no está en la nube');
      if (typeof row.photo_path === 'string' && row.photo_path) return 'skipped';
      const clean = normalizePurchasePhoto(dataUrl);
      if (!clean) throw new PosError('La foto del comprobante no es válida o pesa demasiado');
      const path = purchasePhotoPath(docId, clean, now(), rand());
      must(await db.storage.upload(PURCHASE_PHOTO_BUCKET, path, clean));
      const r = await rpc('purchase_doc_photos', [{ id: docId, photo_path: path }]);
      if (r.errors.length) throw new PosError(r.errors[0].message);
      return r.uploaded ? 'uploaded' : 'skipped';
    },
  };
}
