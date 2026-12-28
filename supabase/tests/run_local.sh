#!/usr/bin/env bash
# Prueba las migraciones en un Postgres local vacío, sin Supabase ni internet.
# Uso: PGHOST=/tmp/pg PGUSER=postgres bash supabase/tests/run_local.sh
# Crea y borra la base "pos_sql_test".
# Cada migración va en su propia transacción (-1), como las aplica scripts/db-apply.sh al proyecto real.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=pos_sql_test
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -o /dev/null -d "$DB" -v ON_ERROR_STOP=1 -f tests/00_supabase_stub.sql
for f in migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  psql -q -o /dev/null -d "$DB" -v ON_ERROR_STOP=1 -1 -f "$f"
done
psql -q -o /dev/null -d "$DB" -v ON_ERROR_STOP=1 \
  -f seed.sql \
  -f tests/01_scenarios.sql \
  -f tests/02_second_batch.sql \
  -f tests/03_third_batch.sql \
  -f tests/04_fourth_batch.sql \
  -f tests/05_fifth_batch.sql \
  -f tests/06_sixth_batch.sql \
  -f tests/07_seventh_batch.sql \
  -f tests/08_eighth_batch.sql \
  -f tests/09_ninth_batch.sql \
  -f tests/10_tenth_batch.sql \
  -f tests/11_eleventh_batch.sql \
  -f tests/12_twelfth_batch.sql \
  -f tests/13_thirteenth_batch.sql \
  -f tests/14_fourteenth_batch.sql \
  -f tests/15_fifteenth_batch.sql \
  -f tests/16_sixteenth_batch.sql \
  -f tests/17_seventeenth_batch.sql \
  -f tests/18_eighteenth_batch.sql \
  -f tests/19_nineteenth_batch.sql \
  -f tests/20_supabase_privileges.sql \
  -f tests/21_claim_business_owner.sql \
  -f tests/22_catalog_cloud.sql \
  -f tests/23_ai_usage.sql \
  -f tests/24_cash_cloud.sql \
  -f tests/25_inventory_team_cloud.sql \
  -f tests/26_import_history.sql \
  -f tests/27_stage_s_review.sql \
  -f tests/28_bulk_selling.sql \
  -f tests/29_granel_en_la_caja.sql \
  -f tests/30_ficha_de_producto.sql \
  -f tests/31_nombre_completo.sql \
  -f tests/32_precio_sugerido.sql \
  -f tests/33_base_publica.sql \
  -f tests/34_etapas_h_i.sql \
  -f tests/35_catalogo_base.sql \
  -f tests/36_trazabilidad_productos.sql \
  -f tests/37_precios_mercado.sql \
  -f tests/38_acceso_abierto_y_pin6.sql \
  -f tests/39_modulo_almacen.sql \
  -f tests/40_almacen_de_facturas.sql \
  -f tests/41_bebidas_del_mercado.sql \
  -f tests/42_lista_compacta.sql \
  -f tests/43_cobro_yape.sql \
  -f tests/44_almacen_etapa_j.sql
# Lo mismo que se revisa en el proyecto real, pero estricto: lo que exista y no esté en la lista también es error.
check="$(psql -q -d "$DB" -v ON_ERROR_STOP=1 -v estricto=1 -f ../scripts/db-check.sql 2>&1)" || { echo "$check" >&2; exit 1; }
psql -q -d postgres -c "drop database $DB"
echo 'TODAS LAS PRUEBAS SQL PASARON'
