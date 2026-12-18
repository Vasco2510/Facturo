-- 0025: bloque 175 (SupabaseRepository II: caja). La caja en la nube usa lo que ya existe (register_sale, void_sale,
-- return_items, open_shift, close_shift, register_cash_move, register_credit_payment, set_credit_limit y las vistas
-- credit_accounts / credit_statement). Lo único nuevo es la limpieza de la prueba contra el proyecto real
-- (scripts/supabase-smoke.ts): una venta no se borra nunca en la app (se anula), así que la prueba necesita una forma
-- de quitar sus propias filas «zz-prueba-».
--
-- purge_test_product(id): borra un producto de prueba «zz-prueba-» con TODO lo que dejó la prueba: las ventas (con
-- sus pagos, devoluciones y movimientos) cuyas líneas son todas de productos «zz-prueba-», y los demás movimientos del
-- producto (el stock inicial); después lo borra con delete_test_product. Nunca toca ventas que incluyan un producto
-- de verdad, ni comprobantes de compra: si el producto está en alguna venta mezclada, se niega.

create or replace function purge_test_product(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p products;
  v_sales uuid[];
begin
  if not has_permission('productos') then raise exception 'No tienes permiso para borrar productos de prueba'; end if;
  select * into p from products where id = p_id for update;
  if not found then raise exception 'Producto no encontrado'; end if;
  if p.barcode not like 'zz-prueba-%' or p.name not like 'zz-prueba-%' then
    raise exception 'Solo se borran productos de prueba (código y nombre empiezan con zz-prueba-)';
  end if;
  if exists (select 1 from purchase_doc_lines where product_id = p_id) then
    raise exception 'Ese producto de prueba está en un comprobante de compra: no se borra';
  end if;
  select coalesce(array_agg(distinct sale_id), '{}') into v_sales from sale_items where product_id = p_id;
  if exists (select 1 from sale_items si join products x on x.id = si.product_id
             where si.sale_id = any (v_sales) and (x.barcode not like 'zz-prueba-%' or x.name not like 'zz-prueba-%')) then
    raise exception 'Una venta mezcla este producto de prueba con productos de verdad: no se borra';
  end if;
  delete from sale_return_items where return_id in (select id from sale_returns where sale_id = any (v_sales));
  delete from sale_returns where sale_id = any (v_sales);
  delete from payments where sale_id = any (v_sales);
  delete from stock_movements where sale_id = any (v_sales);
  delete from sale_items where sale_id = any (v_sales);
  delete from sales where id = any (v_sales);
  delete from stock_movements where product_id = p_id;
  perform delete_test_product(p_id);
end;
$$;

revoke execute on function purge_test_product(uuid) from public, anon;
grant execute on function purge_test_product(uuid) to authenticated;
