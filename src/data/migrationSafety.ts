/**
 * Guardia de las migraciones: encuentra las sentencias que borran o reescriben datos del dueño (tablas, columnas,
 * filas). Las funciones SQL (cuerpos `$$ … $$`) no cuentan: corren cuando el dueño usa la app, con sus reglas y
 * pruebas; lo peligroso es lo que se ejecuta UNA vez al aplicar la migración sobre los datos reales.
 * La usa src/data/migrationSafety.test.ts sobre supabase/migrations/*.sql.
 */
export type DestructiveKind = 'drop table' | 'drop schema' | 'drop column' | 'truncate' | 'delete' | 'update' | 'cambio de tipo';

export interface DestructiveStatement {
  kind: DestructiveKind;
  /** La sentencia, en una línea y recortada, para el mensaje de la prueba. */
  text: string;
}

/** Comentario que aprueba UNA sentencia destructiva; necesita un motivo escrito después de los dos puntos. */
export const APPROVAL = /--\s*aprobado-borra-datos:[ \t]*\S/;

const RULES: Array<[DestructiveKind, RegExp]> = [
  ['drop table', /^drop table (?!(if exists )?pg_temp\.)/],
  ['drop schema', /^drop schema\b/],
  // «alter table t drop x» también borra la columna x (la palabra «column» es opcional).
  ['drop column', /^alter table .* drop (?!constraint\b|not null\b|default\b|identity\b|expression\b)/],
  ['truncate', /^truncate\b/],
  ['delete', /^delete from\b/],
  ['update', /^update \S+ set\b/],
  ['cambio de tipo', /^alter table .* alter (column )?\S+ (set data )?type\b/],
];

export function destructiveStatements(sql: string): DestructiveStatement[] {
  const flat = sql
    .replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, '$$$$') // cuerpos de funciones y bloques do
    .replace(/'(?:[^']|'')*'/g, "''"); // textos
  const out: DestructiveStatement[] = [];
  for (const chunk of flat.split(';')) {
    const approved = APPROVAL.test(chunk);
    const text = chunk.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!text) continue;
    const rule = RULES.find(([, re]) => re.test(text));
    if (rule && !approved) out.push({ kind: rule[0], text: text.slice(0, 100) });
  }
  return out;
}
