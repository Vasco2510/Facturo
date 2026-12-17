#!/usr/bin/env bash
# Prueba las migraciones en un Postgres local vacío, sin Supabase ni internet.
# Uso: PGHOST=/tmp/pg PGUSER=postgres bash supabase/tests/run_local.sh
# Crea y borra la base "pos_sql_test".
set -euo pipefail
cd "$(dirname "$0")/.."
DB=pos_sql_test
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -o /dev/null -d "$DB" -v ON_ERROR_STOP=1 \
  -f tests/00_supabase_stub.sql \
  -f migrations/0001_init.sql \
  -f migrations/0002_roles_rls_and_ops.sql \
  -f migrations/0003_reports_and_shifts.sql \
  -f migrations/0004_promotions_customers_inventory.sql \
  -f migrations/0005_codes_and_activity.sql \
  -f migrations/0006_suppliers_wholesale_accounting.sql \
  -f migrations/0007_fiado_payment_method.sql \
  -f migrations/0008_count_profit_expiry_credit.sql \
  -f migrations/0009_waste_bulk_prices_credit_age.sql \
  -f migrations/0010_cash_moves_supplier_returns_abc_combos.sql \
  -f migrations/0011_category_count_scheduled_prices_daily_goal.sql \
  -f migrations/0012_quick_keys_low_margin_cashier_report.sql \
  -f migrations/0013_suggested_order_idle_weekday_price_changes.sql \
  -f migrations/0014_customer_visit_pairs_catalog.sql \
  -f migrations/0015_heatmap_lapsed_goal_history_reasons.sql \
  -f migrations/0016_sale_search_shifts_catalog_review_supplier_sales.sql \
  -f migrations/0017_sales_by_date_negative_stock_inventory_days.sql \
  -f migrations/0018_team_roles_permissions.sql \
  -f migrations/0019_product_photos_import.sql \
  -f migrations/0020_appearance.sql \
  -f migrations/0021_purchase_docs_payables.sql \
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
  -f tests/19_nineteenth_batch.sql
psql -q -d postgres -c "drop database $DB"
