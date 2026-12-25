#!/usr/bin/env bash
# Respaldo de los datos de la base de Supabase (todas las tablas de `public`) en CSV, en UNA foto consistente
# (transacción de solo lectura «repeatable read»: todas las tablas del mismo instante).
#
# Uso:
#   bash scripts/db-backup.sh                 respaldo a .cache/respaldos/AAAA-MM-DD_HHMMSS/
#   bash scripts/db-backup.sh antes-0036      con una etiqueta en el nombre de la carpeta
#
# Lo llama solo db-apply.sh antes de aplicar migraciones o cargar el catálogo. Restaurar: scripts/db-restore.sh.
# Se usa psql `\copy` y no pg_dump porque el proyecto usa Postgres 17 y el pg_dump 16 de la PC no lo acepta.
# Qué NO cubre: las cuentas (Supabase Auth, esquema auth) y los archivos de Storage (logo, fotos): siguen en Supabase.
#
# SEGURIDAD: los respaldos tienen datos reales del negocio. Van a .cache/ (ignorado por git); nunca al repo, que es
# público. La conexión sale de scripts/db-env.sh (la clave nunca se imprime).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$ROOT/scripts/db-env.sh"

tag="${1:-}"
[ -z "$tag" ] || [[ "$tag" =~ ^[a-z0-9-]+$ ]] || { echo "Etiqueta inválida (solo a-z, 0-9 y -): $tag" >&2; exit 2; }
BASE="${FACTURO_BACKUP_DIR:-$ROOT/.cache/respaldos}"
DIR="$BASE/$(date -u +%Y-%m-%d_%H%M%S)${tag:+_$tag}"
mkdir -p "$DIR"
winpath() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

PSQL=(psql -X -q -v ON_ERROR_STOP=1)
tables="$("${PSQL[@]}" -At -c "select tablename from pg_tables where schemaname = 'public' order by tablename" | tr -d '\r')"
[ -n "$tables" ] || { echo "La base no tiene tablas en public." >&2; exit 1; }

script="$DIR/.respaldo.sql"
{
  echo "begin isolation level repeatable read read only;"
  echo "\\o '$(winpath "$DIR/_tablas.txt")'"
  echo "select current_setting('server_version') as servidor, now() as foto \\gset"
  while IFS= read -r t; do
    [[ "$t" =~ ^[a-z0-9_]+$ ]] || { echo "Nombre de tabla raro: $t" >&2; exit 1; }
    echo "\\copy public.$t to '$(winpath "$DIR/$t.csv")' with (format csv, header true, encoding 'UTF8')"
    echo "\\qecho -n '$t;'"
    echo "select count(*) from public.$t \\g (tuples_only=on format=unaligned)"
  done <<< "$tables"
  echo "\\o"
  echo "commit;"
  echo "\\qecho 'servidor;' :'servidor'"
  echo "\\qecho 'foto;' :'foto'"
} > "$script"

"${PSQL[@]}" -At -f "$script" > "$DIR/_info.txt" || { rm -f "$script"; echo "Falló el respaldo (carpeta incompleta: $DIR)." >&2; exit 1; }
rm -f "$script"
# Cada tabla debe tener su archivo y el conteo hecho en la misma foto.
n=0; rows=0
while IFS=';' read -r t c; do
  [ -f "$DIR/$t.csv" ] || { echo "Falta $t.csv en el respaldo." >&2; exit 1; }
  n=$((n + 1)); rows=$((rows + c))
done < <(tr -d '\r' < "$DIR/_tablas.txt")
[ "$n" -eq "$(printf '%s\n' "$tables" | wc -l)" ] || { echo "El respaldo no tiene todas las tablas." >&2; exit 1; }
echo "Respaldo listo: $n tablas, $rows filas → ${DIR#$ROOT/}"
