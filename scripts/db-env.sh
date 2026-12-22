#!/usr/bin/env bash
# Conexión segura a la base de Supabase, compartida por db-apply.sh y db-backup.sh (se carga con `source`).
# Lee SUPABASE_DB_URL de .env.local (o FACTURO_DB_URL) y la separa en PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE solo
# para este proceso: la cadena y la clave nunca se imprimen ni van en la línea de comandos. No usar `set -x`.
# Requiere ROOT definido por quien lo carga.
for d in "/c/Program Files/PostgreSQL/17/bin" "/c/Program Files/PostgreSQL/16/bin" /usr/lib/postgresql/17/bin /usr/lib/postgresql/16/bin; do
  if [ -x "$d/psql" ] || [ -x "$d/psql.exe" ]; then PATH="$d:$PATH"; break; fi
done
command -v psql >/dev/null || { echo "No encuentro psql (PostgreSQL 16 o 17)." >&2; exit 1; }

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
# Siempre UTF-8: en Windows psql usaría la página de códigos de la consola y dañaría tildes y «¡» en respaldos.
export PGCLIENTENCODING=UTF8
[ -z "$pass" ] || export PGPASSWORD="$pass"
case "$host" in localhost|127.0.0.1|::1) ;; *) export PGSSLMODE="${PGSSLMODE:-require}";; esac
unset URL rest cred pass

