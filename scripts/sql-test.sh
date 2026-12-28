#!/usr/bin/env bash
# Corre supabase/tests/run_local.sh en un Postgres 16 temporal propio (puerto 5439, sin contraseña, solo localhost),
# sin tocar el Postgres instalado. Los datos van a .cache/pgtest (ignorado por git) y el servidor se apaga al final.
# Uso: bash scripts/sql-test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for d in "/c/Program Files/PostgreSQL/16/bin" /usr/lib/postgresql/16/bin; do
  [ -x "$d/initdb" ] || [ -x "$d/initdb.exe" ] && PATH="$d:$PATH" && break
done
command -v initdb >/dev/null || { echo "No encuentro Postgres 16 (initdb)." >&2; exit 1; }
DATA="$ROOT/.cache/pgtest"
PORT=5439
if [ ! -f "$DATA/PG_VERSION" ]; then
  mkdir -p "$ROOT/.cache"
  # ICU: con locale C, lower('Ó') no cambia y falla la prueba 13.
  initdb -D "$DATA" -U postgres --auth=trust -E UTF8 --locale-provider=icu --icu-locale=es-PE --locale=C >/dev/null
fi
# PGTEST_OPTS: opciones extra del servidor (en CI: carpeta del socket Unix en /tmp, la de siempre no es del usuario).
pg_ctl -D "$DATA" status >/dev/null 2>&1 || pg_ctl -D "$DATA" -o "-p $PORT -c listen_addresses=localhost ${PGTEST_OPTS:-}" -l "$ROOT/.cache/pgtest.log" -w start >/dev/null \
  || { echo "No arrancó el Postgres de prueba; su registro:" >&2; cat "$ROOT/.cache/pgtest.log" >&2; exit 1; }
trap 'pg_ctl -D "$DATA" -m fast stop >/dev/null 2>&1 || true' EXIT
PGHOST=localhost PGPORT=$PORT PGUSER=postgres bash "$ROOT/supabase/tests/run_local.sh"
PGHOST=localhost PGPORT=$PORT PGUSER=postgres bash "$ROOT/supabase/tests/backup_restore.sh"
