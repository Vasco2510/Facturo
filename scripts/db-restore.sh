#!/usr/bin/env bash
# Restaura un respaldo de scripts/db-backup.sh: REEMPLAZA los datos de las tablas de `public` por los del respaldo.
#
# Uso:
#   bash scripts/db-restore.sh .cache/respaldos/<carpeta> --confirmo-reemplazar
#
# Antes de tocar nada hace un respaldo «antes-de-restaurar» del estado actual (así también se puede deshacer).
# Todo va en UNA transacción: si algo falla, la base queda exactamente como estaba.
# Sirve con respaldos más viejos que la base: se cargan solo las columnas que trae el CSV (las nuevas toman su valor
# por defecto). No restaura public.schema_migrations (las migraciones aplicadas siguen siendo las de la base) ni el
# catálogo base si no viene en el respaldo. Los disparadores de las tablas se apagan durante la carga (para no
# duplicar notas de actividad ni códigos) y se vuelven a encender.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${1:-}"; OK="${2:-}"
[ -n "$SRC" ] && [ -f "$SRC/_tablas.txt" ] || { echo "Uso: bash scripts/db-restore.sh <carpeta de respaldo> --confirmo-reemplazar" >&2; exit 2; }
[ "$OK" = "--confirmo-reemplazar" ] || { echo "Esto reemplaza los datos de la base. Agrega --confirmo-reemplazar para seguir." >&2; exit 2; }
SRC="$(cd "$SRC" && pwd)"
source "$ROOT/scripts/db-env.sh"
winpath() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
PSQL=(psql -X -q -v ON_ERROR_STOP=1)

bash "$ROOT/scripts/db-backup.sh" antes-de-restaurar

# Tablas del respaldo que existen hoy, menos el registro de migraciones; en orden de dependencias (padres primero).
list="$(tr -d '\r' < "$SRC/_tablas.txt" | cut -d';' -f1 | grep -vx 'schema_migrations' | paste -sd, -)"
[[ "$list" =~ ^[a-z0-9_,]+$ ]] || { echo "Lista de tablas rara en el respaldo." >&2; exit 1; }
order="$("${PSQL[@]}" -At <<SQL
with recursive t as (
  select c.oid, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and c.relname = any (string_to_array('$list', ','))
), dep as (
  select distinct k.conrelid child, k.confrelid parent from pg_constraint k
  where k.contype = 'f' and k.conrelid <> k.confrelid
    and k.conrelid in (select oid from t) and k.confrelid in (select oid from t)
), lvl as (
  select oid, 0 d from t
  union all
  select dep.child, lvl.d + 1 from lvl join dep on dep.parent = lvl.oid where lvl.d < 50
)
select t.relname from t join lvl using (oid) group by t.relname order by max(d), t.relname;
SQL
)"
order="$(printf '%s' "$order" | tr -d '\r')"
[ -n "$order" ] || { echo "Ninguna tabla del respaldo existe en la base." >&2; exit 1; }

script="$(mktemp)"
trap 'rm -f "$script"' EXIT
{
  echo "begin;"
  echo "truncate $(printf 'public.%s, ' $order | sed 's/, $//');"
  for t in $order; do
    cols="$(head -1 "$SRC/$t.csv" | tr -d '\r')"
    [[ "$cols" =~ ^[a-z0-9_,]+$ ]] || { echo "Encabezado raro en $t.csv" >&2; exit 1; }
    echo "alter table public.$t disable trigger user;"
    echo "\\copy public.$t ($cols) from '$(winpath "$SRC/$t.csv")' with (format csv, header true, encoding 'UTF8')"
    echo "alter table public.$t enable trigger user;"
  done
  # Contadores (identity/serial) por encima del máximo restaurado.
  cat <<'SQL'
do $$
declare r record; m bigint;
begin
  for r in select c.relname tbl, a.attname col, pg_get_serial_sequence('public.' || c.relname, a.attname) seq
           from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
           where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
             and pg_get_serial_sequence('public.' || c.relname, a.attname) is not null loop
    execute format('select max(%I) from public.%I', r.col, r.tbl) into m;
    if m is not null then perform setval(r.seq, m); end if;
  end loop;
end $$;
SQL
  echo "commit;"
} > "$script"

echo "Restaurando $(printf '%s\n' $order | wc -l) tablas desde ${SRC#$ROOT/}…"
"${PSQL[@]}" -f "$(winpath "$script")" 2> >(grep -v -E 'NOTICE:' >&2) || { echo "Falló: no se cambió nada (todo iba en una transacción)." >&2; exit 1; }
echo "Restaurado. Si no era lo que querías, el estado anterior quedó en el respaldo «antes-de-restaurar»."
