import { describe, expect, it } from 'vitest';
import { destructiveStatements } from './migrationSafety';

// Sin @types/node en el proyecto: se carga fs de forma dinámica (solo corre en las pruebas, en Node).
const nodeFs = 'node:fs';
const DIR = new URL('../../supabase/migrations/', import.meta.url);

describe('destructiveStatements', () => {
  it('encuentra lo que borra o reescribe datos fuera de las funciones', () => {
    const sql = [
      'create table x (id int);',
      'drop table products;',
      'alter table sales drop column total;',
      'truncate stock_movements;',
      'delete from customers where true;',
      'update products set price_cents = 0;',
      'alter table products alter column name type varchar(10);',
      'drop schema public cascade;',
    ].join('\n');
    expect(destructiveStatements(sql).map((s) => s.kind)).toEqual([
      'drop table',
      'drop column',
      'truncate',
      'delete',
      'update',
      'cambio de tipo',
      'drop schema',
    ]);
  });

  it('no se fija en el cuerpo de las funciones, los comentarios ni las tablas temporales', () => {
    const sql = `
-- delete from products; (esto es un comentario)
create function f() returns void language plpgsql as $$
begin
  delete from product_codes where code = 'x';
  update products set price_cents = 1 where id = 'y';
  drop table if exists pg_temp.pos_lines;
end $$;
create function g() returns text language sql as $body$ select 'truncate products;' $body$;
alter table activity_log drop constraint activity_log_kind_check;
drop function if exists viejo(int);
drop view if exists catalog_products;
insert into settings (id) values (1) on conflict do nothing;
select 'drop table products;';`;
    expect(destructiveStatements(sql)).toEqual([]);
  });

  it('acepta una sentencia aprobada con su motivo en la línea anterior', () => {
    const ok = `-- aprobado-borra-datos: la columna nunca se usó (bloque 999)\nalter table products drop column nada;`;
    expect(destructiveStatements(ok)).toEqual([]);
    const sinMotivo = `-- aprobado-borra-datos:\nalter table products drop column nada;`;
    expect(destructiveStatements(sinMotivo)).toHaveLength(1);
  });
});

describe('supabase/migrations', () => {
  it('ninguna migración borra ni reescribe datos del dueño sin aprobación explícita', async () => {
    const fs: { readdirSync(d: URL): string[]; readFileSync(f: URL, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const files = fs.readdirSync(DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    expect(files.length).toBeGreaterThan(30);
    const found = files.flatMap((f) =>
      destructiveStatements(fs.readFileSync(new URL(f, DIR), 'utf8')).map((s) => `${f}: ${s.kind} → ${s.text}`),
    );
    // Si esto falla: reescribe la migración para que solo AGREGUE (columna nueva con valor por defecto, copiar datos a
    // la nueva estructura sin borrar la vieja…). Si de verdad hace falta, ver la regla en supabase/README.md.
    expect(found).toEqual(KNOWN);
  });
});

/**
 * Sentencias de migraciones YA APLICADAS que se revisaron una por una (no borran datos del dueño). No agregar aquí
 * nada nuevo: una migración nueva usa `-- aprobado-borra-datos: motivo`.
 */
const KNOWN: string[] = [
  // Rellena los permisos de perfiles que no tenían (null); no cambia ni borra ninguno existente.
  '0018_team_roles_permissions.sql: update → update profiles set permissions = pos_default_permissions(role::text) where permissions is null',
];
