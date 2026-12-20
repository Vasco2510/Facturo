#!/usr/bin/env bash
# Aplica supabase/migrations/*.sql en orden a la base de Supabase, cada archivo en su propia transacción, y anota las
# aplicadas en public.schema_migrations para no repetirlas. Si una falla, esa se revierte sola y el script se detiene.
#
# Uso:
#   bash scripts/db-apply.sh             aplica las pendientes
#   bash scripts/db-apply.sh --estado    lista aplicadas y pendientes (no cambia nada)
#   bash scripts/db-apply.sh --revisar   corre scripts/db-check.sql (qué falta en la base; no cambia nada)
#   bash scripts/db-apply.sh --catalogo  carga el catálogo base (bloque 187): corre .cache/off/catalog-base-*.sql, que
#                                        arma `npm run catalog:build`; cada parte es import_catalog_base (repetible)
#
# La conexión sale de SUPABASE_DB_URL en .env.local (ignorado por git): la cadena del «Session pooler» del panel de
# Supabase (Connect › Session pooler), con la clave de la base. Si el usuario quedó como «postgres.xxxx», se completa
# con el id del proyecto de VITE_SUPABASE_URL. Para probar este script contra otro Postgres: FACTURO_DB_URL=… bash …
#
# SEGURIDAD: la cadena y la clave nunca se imprimen ni van en la línea de comandos de psql: se separan en
# PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE solo para este proceso. No usar `set -x` aquí.
# Nunca carga supabase/seed.sql (datos de demostración): la base real es para los datos de verdad.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for d in "/c/Program Files/PostgreSQL/16/bin" "/c/Program Files/PostgreSQL/17/bin" /usr/lib/postgresql/16/bin; do
  if [ -x "$d/psql" ] || [ -x "$d/psql.exe" ]; then PATH="$d:$PATH"; break; fi
done
command -v psql >/dev/null || { echo "No encuentro psql (PostgreSQL 16)." >&2; exit 1; }

MODE="${1:-aplicar}"
case "$MODE" in aplicar|--estado|--revisar|--catalogo) ;; *) echo "Uso: bash scripts/db-apply.sh [--estado|--revisar|--catalogo]" >&2; exit 2;; esac

env_value() { # valor de una clave de .env.local, sin comillas ni \r
  [ -f "$ROOT/.env.local" ] || return 0
  grep -E "^$1=" "$ROOT/.env.local" | head -1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'\$//"
}
urldecode() { local s="${1//+/ }"; printf '%b' "${s//%/\\x}"; }

URL="${FACTURO_DB_URL:-$(env_value SUPABASE_DB_URL)}"
[ -n "$URL" ] || { echo "Falta SUPABASE_DB_URL en .env.local (cadena del Session pooler de Supabase)." >&2; exit 1; }
case "$URL" in postgres://*|postgresql://*) ;; *) echo "SUPABASE_DB_URL no empieza con postgresql://" >&2; exit 1;; esac

# postgresql://usuario[:clave]@host[:puerto][/base][?opciones]
rest="${URL#*://}"
rest="${rest%%\?*}"
cred="${rest%@*}"
[ "$cred" != "$rest" ] || cred=""
hostpart="${rest##*@}"
db="postgres"
if [ "${hostpart#*/}" != "$hostpart" ]; then db="${hostpart#*/}"; hostpart="${hostpart%%/*}"; fi
host="${hostpart%%:*}"
port="5432"
[ "${hostpart#*:}" = "$hostpart" ] || port="${hostpart#*:}"
user="${cred%%:*}"
pass=""
[ "${cred#*:}" = "$cred" ] || pass="${cred#*:}"
user="$(urldecode "$user")"
pass="$(urldecode "$pass")"

if [ "$user" = "postgres.xxxx" ] || [ "$user" = "postgres.[YOUR-PROJECT-REF]" ]; then
  ref="$(env_value VITE_SUPABASE_URL | sed -E 's#^https?://([^.]+)\..*#\1#')"
  [ -n "$ref" ] || { echo "El usuario de SUPABASE_DB_URL es un marcador y no hay VITE_SUPABASE_URL para completarlo." >&2; exit 1; }
  user="postgres.$ref"
  echo "Aviso: el usuario de SUPABASE_DB_URL era un marcador; uso postgres.<id del proyecto de VITE_SUPABASE_URL>."
fi
case "$pass" in
  *YOUR-PASSWORD*|*tu_clave*|*TU_CLAVE*|*tu-clave*|*xxxx*)
    echo "La clave de SUPABASE_DB_URL en .env.local es un marcador: pon la clave real de la base (Supabase ›" >&2
    echo "Project Settings › Database; si no la recuerdas, «Reset database password») y vuelve a correr." >&2
    exit 1;;
esac

export PGHOST="$host" PGPORT="$port" PGUSER="$user" PGDATABASE="$db" PGAPPNAME="facturo-db-apply" PGCONNECT_TIMEOUT=20
[ -z "$pass" ] || export PGPASSWORD="$pass"
case "$host" in localhost|127.0.0.1|::1) ;; *) export PGSSLMODE="${PGSSLMODE:-require}";; esac
unset URL rest cred pass

PSQL=(psql -X -q -v ON_ERROR_STOP=1)

if [ "$MODE" = "--revisar" ]; then
  exec "${PSQL[@]}" -f "$ROOT/scripts/db-check.sql"
fi

if [ "$MODE" = "--catalogo" ]; then
  shopt -s nullglob
  parts=("$ROOT"/.cache/off/catalog-base-[0-9]*.sql)
  [ ${#parts[@]} -gt 0 ] || { echo "No hay .cache/off/catalog-base-*.sql: corre antes npm run catalog:build" >&2; exit 1; }
  echo "Cargando el catálogo base: ${#parts[@]} parte(s)…"
  for f in "${parts[@]}"; do
    printf '  %s: ' "$(basename "$f")"
    "${PSQL[@]}" -At -1 -f "$f" || { echo "Falló $(basename "$f") (esa parte se revirtió; las anteriores quedan)." >&2; exit 1; }
  done
  "${PSQL[@]}" -At -c "select 'En catalog_base: ' || sum(n) || ' (' || string_agg(source || ' ' || n, ', ' order by source) || ')' from (select source, count(*) n from public.catalog_base group by source) s" || true
  exit 0
fi

echo "Conectando a $PGHOST:$PGPORT…"
"${PSQL[@]}" -At -c "select 'Postgres ' || current_setting('server_version')" || {
  echo "No pude conectar. Revisa SUPABASE_DB_URL en .env.local (clave, Session pooler, internet)." >&2; exit 1; }

# Registro de migraciones: solo lo ve el dueño de la base (ni anon ni authenticated, aunque Supabase dé permisos por defecto).
"${PSQL[@]}" <<'SQL'
set client_min_messages = warning;
create table if not exists public.schema_migrations (
  version text primary key,          -- nombre del archivo, p. ej. 0001_init.sql
  checksum text not null,            -- md5 del archivo al aplicarlo
  applied_at timestamptz not null default now()
);
alter table public.schema_migrations enable row level security;
revoke all on public.schema_migrations from anon, authenticated;
SQL

applied="$("${PSQL[@]}" -At -F '|' -c "select version, checksum from public.schema_migrations order by version")"
pending=0
for f in "$ROOT"/supabase/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  v="$(basename "$f")"
  [[ "$v" =~ ^[0-9]{4}_[a-z0-9_]+\.sql$ ]] || { echo "Nombre de migración raro: $v" >&2; exit 1; }
  sum="$(md5sum "$f" | cut -d' ' -f1)"
  old="$(printf '%s\n' "$applied" | awk -F'|' -v v="$v" '$1 == v { print $2 }')"
  if [ -n "$old" ]; then
    if [ "$old" != "$sum" ]; then echo "  ya aplicada: $v (OJO: el archivo cambió después de aplicarla)"
    elif [ "$MODE" = "--estado" ]; then echo "  ya aplicada: $v"; fi
    continue
  fi
  pending=$((pending + 1))
  if [ "$MODE" = "--estado" ]; then echo "  pendiente:   $v"; continue; fi
  echo "  aplicando:   $v"
  if ! "${PSQL[@]}" -1 -f "$f" -c "insert into public.schema_migrations (version, checksum) values ('$v', '$sum')" \
       2> >(grep -v -E '^(psql:[^ ]+: )?NOTICE:' >&2); then
    echo "Falló $v: se revirtió entera (la base quedó como antes de ese archivo). Corrígela y vuelve a correr." >&2
    exit 1
  fi
done

if [ "$MODE" = "--estado" ]; then echo "Pendientes: $pending"; exit 0; fi
echo "Listo: $pending migración(es) aplicada(s). Para revisar qué falta: bash scripts/db-apply.sh --revisar"
