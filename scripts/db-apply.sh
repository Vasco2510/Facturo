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
#   bash scripts/db-apply.sh --bebidas   carga las bebidas del mercado (bloque 263): .cache/bebidas/carga-*.sql (repetible).
#   bash scripts/db-apply.sh --mercado   carga los productos de bodega del mercado (bloque 273): .cache/mercado/carga-catalogo.sql
#                                       (fichas «mercado» del catálogo base) y carga-precios.sql (precios solo de los
#                                       códigos que la bodega ya tiene). Repetible.
#   bash scripts/db-apply.sh --productos carga productos sueltos (p. ej. una lista de precios): .cache/productos/carga.sql
#                                       (respalda antes, una sola transacción; el archivo debe ser repetible).
#   bash scripts/db-apply.sh --precios   carga los precios del mercado (bloque 228): corre .cache/precios/carga.sql, que
#                                        arma `npm run precios:mercado` (import_market_prices, repetible)
#
# La conexión sale de SUPABASE_DB_URL en .env.local (ignorado por git): la cadena del «Session pooler» del panel de
# Supabase (Connect › Session pooler), con la clave de la base. Si el usuario quedó como «postgres.xxxx», se completa
# con el id del proyecto de VITE_SUPABASE_URL. Para probar este script contra otro Postgres: FACTURO_DB_URL=… bash …
#
# SEGURIDAD: la cadena y la clave nunca se imprimen ni van en la línea de comandos de psql (scripts/db-env.sh las
# separa en PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE solo para este proceso). No usar `set -x` aquí.
# Nunca carga supabase/seed.sql (datos de demostración): la base real es para los datos de verdad.
# DATOS DEL DUEÑO: antes de aplicar migraciones o cargar el catálogo hace un respaldo (scripts/db-backup.sh); si el
# respaldo falla, no cambia nada. Las migraciones no pueden borrar datos sin aprobación: src/data/migrationSafety.test.ts.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:-aplicar}"
case "$MODE" in aplicar|--estado|--revisar|--catalogo|--precios|--bebidas|--productos|--mercado) ;; *) echo "Uso: bash scripts/db-apply.sh [--estado|--revisar|--catalogo|--precios|--bebidas|--productos|--mercado]" >&2; exit 2;; esac

source "$ROOT/scripts/db-env.sh"

PSQL=(psql -X -q -v ON_ERROR_STOP=1)

if [ "$MODE" = "--revisar" ]; then
  exec "${PSQL[@]}" -f "$ROOT/scripts/db-check.sql"
fi

if [ "$MODE" = "--precios" ]; then
  f="$ROOT/.cache/precios/carga.sql"
  [ -s "$f" ] || { echo "No hay .cache/precios/carga.sql: corre antes npm run precios:mercado" >&2; exit 1; }
  bash "$ROOT/scripts/db-backup.sh" antes-de-precios || { echo "Sin respaldo no cargo nada." >&2; exit 1; }
  echo "Cargando precios del mercado…"
  "${PSQL[@]}" -At -1 -f "$f" || { echo "Falló la carga (se revirtió entera)." >&2; exit 1; }
  "${PSQL[@]}" -At -c "select 'Última lectura por tienda: ' || coalesce(string_agg(store || ' ' || n, ', ' order by store), 'ninguna') from (select store, count(*) n from public.market_prices_latest group by store) s" || true
  exit 0
fi

if [ "$MODE" = "--mercado" ]; then
  d="$ROOT/.cache/mercado"
  [ -s "$d/carga-catalogo.sql" ] || { echo "No hay .cache/mercado/carga-catalogo.sql: corre antes npm run mercado:productos" >&2; exit 1; }
  bash "$ROOT/scripts/db-backup.sh" antes-de-mercado || { echo "Sin respaldo no cargo nada." >&2; exit 1; }
  echo "Cargando las fichas del mercado en el catálogo base…"
  "${PSQL[@]}" -At -1 -f "$d/carga-catalogo.sql" | tail -1 || { echo "Falló la carga del catálogo (se revirtió entera)." >&2; exit 1; }
  if [ -s "$d/carga-precios.sql" ]; then
    echo "Cargando los precios de los productos que la bodega ya tiene…"
    "${PSQL[@]}" -At -1 -f "$d/carga-precios.sql" | tail -1 || { echo "Falló la carga de precios (se revirtió entera)." >&2; exit 1; }
  fi
  "${PSQL[@]}" -At -c "select 'Fichas de mercado en el catalogo base: ' || count(*) || ' (con codigo ' || count(barcode) || ')' from public.catalog_base where source = 'mercado'" || true
  "${PSQL[@]}" -At -c "select 'Productos de la bodega con precio de mercado: ' || count(distinct barcode) from public.market_prices_latest" || true
  exit 0
fi

if [ "$MODE" = "--productos" ]; then
  f="$ROOT/.cache/productos/carga.sql"
  [ -s "$f" ] || { echo "No hay .cache/productos/carga.sql" >&2; exit 1; }
  bash "$ROOT/scripts/db-backup.sh" antes-de-productos || { echo "Sin respaldo no cargo nada." >&2; exit 1; }
  echo "Cargando productos…"
  "${PSQL[@]}" -At -1 -f "$f" || { echo "Falló la carga (se revirtió entera)." >&2; exit 1; }
  "${PSQL[@]}" -At -c "select 'Productos en la base: ' || count(*) || ' (activos ' || count(*) filter (where active) || ')' from public.products" || true
  exit 0
fi

if [ "$MODE" = "--bebidas" ]; then
  d="$ROOT/.cache/bebidas"
  [ -s "$d/carga-bebidas.sql" ] || { echo "No hay .cache/bebidas/carga-bebidas.sql: corre antes npm run bebidas:mercado" >&2; exit 1; }
  bash "$ROOT/scripts/db-backup.sh" antes-de-bebidas || { echo "Sin respaldo no cargo nada." >&2; exit 1; }
  echo "Cargando las bebidas del mercado…"
  "${PSQL[@]}" -At -1 -f "$d/carga-bebidas.sql" | tail -1 || { echo "Falló la carga de precios (se revirtió entera)." >&2; exit 1; }
  echo "Cargando sus fichas en el catálogo base…"
  "${PSQL[@]}" -At -1 -f "$d/carga-catalogo.sql" | tail -1 || { echo "Falló la carga del catálogo (se revirtió entera)." >&2; exit 1; }
  "${PSQL[@]}" -At -c "select 'Bebidas por tienda: ' || string_agg(store || ' ' || n, ', ' order by store) from (select store, count(*) n from public.market_drinks_latest group by store) s" || true
  "${PSQL[@]}" -At -c "select 'Fichas de mercado en el catalogo base: ' || count(*) from public.catalog_base where source = 'mercado'" || true
  exit 0
fi

if [ "$MODE" = "--catalogo" ]; then
  shopt -s nullglob
  parts=("$ROOT"/.cache/off/catalog-base-[0-9]*.sql)
  [ ${#parts[@]} -gt 0 ] || { echo "No hay .cache/off/catalog-base-*.sql: corre antes npm run catalog:build" >&2; exit 1; }
  bash "$ROOT/scripts/db-backup.sh" antes-de-catalogo || { echo "Sin respaldo no cargo nada." >&2; exit 1; }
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
todo=()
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
  if [ "$MODE" = "--estado" ]; then echo "  pendiente:   $v"; fi
  todo+=("$f")
done
pending=${#todo[@]}

if [ "$MODE" != "--estado" ] && [ "$pending" -gt 0 ]; then
  first="$(basename "${todo[0]}")"
  bash "$ROOT/scripts/db-backup.sh" "antes-${first%%_*}" || { echo "Sin respaldo no aplico migraciones." >&2; exit 1; }
  for f in "${todo[@]}"; do
    v="$(basename "$f")"
    sum="$(md5sum "$f" | cut -d' ' -f1)"
    echo "  aplicando:   $v"
    if ! "${PSQL[@]}" -1 -f "$f" -c "insert into public.schema_migrations (version, checksum) values ('$v', '$sum')" \
         2> >(grep -v -E '^(psql:[^ ]+: )?NOTICE:' >&2); then
      echo "Falló $v: se revirtió entera (la base quedó como antes de ese archivo). Corrígela y vuelve a correr." >&2
      exit 1
    fi
  done
fi

if [ "$MODE" = "--estado" ]; then echo "Pendientes: $pending"; exit 0; fi
echo "Listo: $pending migración(es) aplicada(s). Para revisar qué falta: bash scripts/db-apply.sh --revisar"
