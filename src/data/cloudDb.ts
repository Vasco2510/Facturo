/**
 * La parte de supabase-js que usa `SupabaseRepository` (bloque 174): leer y escribir tablas y vistas, llamar
 * funciones (rpc) y guardar archivos en Storage. Es una interfaz propia y pequeña para poder probar el repositorio
 * con un cliente falso sin red (`testing/fakeCloudDb.ts`); la real la arma `asCloudDb` en `supabaseClient.ts`.
 *
 * Los archivos viajan como data URL (como los guarda la app); la conversión a Blob la hace el adaptador.
 */
import { cloudErrorText, isExpiredError, isNetworkError, type CloudError } from './cloudAuth';
import { PosError } from './repository';

export type CloudValue = string | number | boolean | null;

export interface CloudFilter {
  /** columna = valor (null: «es nulo»). */
  eq?: Record<string, CloudValue>;
  /** columna dentro de la lista. */
  in?: Record<string, (string | number)[]>;
  /** la columna (arreglo) contiene todos estos valores. */
  contains?: Record<string, (string | number)[]>;
}

export interface CloudSelect extends CloudFilter {
  order?: { column: string; ascending?: boolean }[];
  /** Sin límite, el adaptador lee todas las filas por páginas (PostgREST corta en 1000). */
  limit?: number;
}

export interface CloudResult<T> {
  data: T;
  error: CloudError | null;
}

export type CloudRow = Record<string, unknown>;

export interface CloudDb {
  select(table: string, q?: CloudSelect): Promise<CloudResult<CloudRow[] | null>>;
  insert(table: string, row: CloudRow): Promise<CloudResult<CloudRow | null>>;
  update(table: string, match: Record<string, CloudValue>, patch: CloudRow): Promise<CloudResult<CloudRow[] | null>>;
  remove(table: string, match: Record<string, CloudValue>): Promise<CloudResult<null>>;
  rpc(fn: string, args?: Record<string, unknown>): Promise<CloudResult<unknown>>;
  storage: {
    /** Sube (o reemplaza) un archivo desde un data URL. */
    upload(bucket: string, path: string, dataUrl: string): Promise<CloudResult<null>>;
    /** El archivo como data URL, o null si no existe. */
    download(bucket: string, path: string): Promise<CloudResult<string | null>>;
    remove(bucket: string, paths: string[]): Promise<CloudResult<null>>;
  };
}

/** Lo que dice la app cuando falta una parte de la nube (las de los bloques 175 y 176). */
export const NOT_IN_CLOUD_YET = 'Todavía no disponible en la nube';

export function notInCloudYet(what: string): PosError {
  return new PosError(`${NOT_IN_CLOUD_YET}: ${what}. Por ahora usa el backend local (sin VITE_BACKEND=supabase).`);
}

export const MISSING_MIGRATION_TEXT = 'La base de la nube no tiene todavía la migración 0023 (catálogo). Avisa al dueño para que la aplique.';

/** Texto en español de una falla de la base (PostgREST / Postgres / Storage). */
export function cloudDbErrorText(e: CloudError): string {
  if (isNetworkError(e) || isExpiredError(e)) return cloudErrorText(e);
  const m = e.message ?? '';
  // Función o vista que no existe: falta aplicar una migración.
  if (e.code === 'PGRST202' || e.code === 'PGRST205' || e.code === '42P01' || e.code === '42883') return MISSING_MIGRATION_TEXT;
  if (e.code === '42501' || /row-level security|permission denied/i.test(m)) return 'No tienes permiso para hacer eso en la nube.';
  if (e.code === '23505') return 'Ya existe un registro con esos datos (código, nombre o PLU repetido).';
  // Los errores de las funciones de las migraciones ya vienen en español (raise exception).
  return m || 'La nube respondió con un error.';
}

/** El dato de una respuesta, o un PosError con el texto en español. */
export function must<T>(res: CloudResult<T>): T {
  if (res.error) throw new PosError(cloudDbErrorText(res.error));
  return res.data;
}
