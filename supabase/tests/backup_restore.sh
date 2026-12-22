#!/usr/bin/env bash
# Prueba de punta a punta del respaldo y la restauración (scripts/db-backup.sh y db-restore.sh) en un Postgres local:
# base con datos (semilla + escenarios de ventas, stock, fiado…) → respaldo → «desastre» (se borra y cambia de todo)
# → restauración → cada tabla debe quedar idéntica (huella md5 de todas sus filas). La corre scripts/sql-test.sh.
# Uso: PGHOST=localhost PGPORT=5439 PGUSER=postgres bash supabase/tests/backup_restore.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(cd .. && pwd)"
DB=pos_backup_test
export PGCLIENTENCODING=UTF8
OUT="$ROOT/.cache/respaldos-prueba"
rm -rf "$OUT"
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
Q() { psql -X -q -At -d "$DB" -v ON_ERROR_STOP=1 "$@"; }
Q -o /dev/null -f tests/00_supabase_stub.sql
for f in migrations/[0-9][0-9][0-9][0-9]_*.sql; do Q -o /dev/null -1 -f "$f"; done
Q -o /dev/null -f seed.sql -f tests/01_scenarios.sql -f tests/02_second_batch.sql

huella() { Q <<'SQL'
select string_agg(tablename || '=' || n || ':' || h, ' ' order by tablename) from (
  select tablename,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', tablename), false, true, '')))[1]::text n,
         (xpath('/row/h/text()', query_to_xml(format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) h from public.%I x', tablename), false, true, '')))[1]::text h
  from pg_tables where schemaname = 'public') s;
SQL
}
antes="$(huella)"
filas="$(Q -c "select count(*) from sales") ventas, $(Q -c "select count(*) from products") productos"

export FACTURO_DB_URL="postgresql://postgres@${PGHOST:-localhost}:${PGPORT:-5432}/$DB" FACTURO_BACKUP_DIR="$OUT"
bash "$ROOT/scripts/db-backup.sh" prueba >/dev/null
dir="$(ls -d "$OUT"/*_prueba)"

# El desastre: borrar ventas y productos, cambiar precios y ajustes.
Q -c "truncate sales, products cascade" -c "update settings set allow_negative_stock = true" >/dev/null
[ "$(huella)" != "$antes" ] || { echo "El desastre no cambió nada: la prueba no prueba." >&2; exit 1; }

# Sin la confirmación no hace nada.
if bash "$ROOT/scripts/db-restore.sh" "$dir" >/dev/null 2>&1; then echo "Restauró sin --confirmo-reemplazar" >&2; exit 1; fi
bash "$ROOT/scripts/db-restore.sh" "$dir" --confirmo-reemplazar >/dev/null
despues="$(huella)"
if [ "$despues" != "$antes" ]; then
  diff <(tr ' ' '\n' <<< "$antes") <(tr ' ' '\n' <<< "$despues") >&2 || true
  echo "La restauración no dejó la base igual." >&2; exit 1
fi
# El estado del desastre quedó respaldado («antes-de-restaurar»): también se puede deshacer.
ls -d "$OUT"/*_antes-de-restaurar >/dev/null

# Respaldo más viejo que la base: una migración posterior agregó una columna. Se restaura igual y la columna nueva
# toma su valor por defecto.
Q -c "alter table products add column zz_nueva text not null default 'x'" >/dev/null
bash "$ROOT/scripts/db-restore.sh" "$dir" --confirmo-reemplazar >/dev/null
[ "$(Q -c "select count(*) from products where zz_nueva = 'x'")" = "$(Q -c "select count(*) from products")" ] || {
  echo "La columna nueva no tomó su valor por defecto." >&2; exit 1; }
Q -c "alter table products drop column zz_nueva" >/dev/null
[ "$(huella)" = "$antes" ] || { echo "Con una columna nueva la restauración no dejó los datos iguales." >&2; exit 1; }

[ -n "${KEEP:-}" ] || psql -q -d postgres -c "drop database $DB"
rm -rf "$OUT"
echo "Respaldo y restauración: la base volvió idéntica ($filas)."
