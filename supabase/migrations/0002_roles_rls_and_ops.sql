-- Segunda parte del esquema: lo que la app ya hace en el navegador, llevado a Postgres.
-- Estado: BORRADOR. Probado solo en un Postgres 16 local con un simulador mínimo de Supabase
-- (supabase/tests/run_local.sh). Aún no se ejecutó en un proyecto real de Supabase.
--
-- Reglas que imita de la app (src/data/localRepository.ts):
-- * El stock solo cambia con movimientos (ventas, ingresos, ajustes, devoluciones, anulaciones).
-- * Los precios se recalculan en el servidor; el cliente solo manda productos y cantidades.
-- * Descuentos, anulaciones y devoluciones exigen un administrador o el PIN de administrador.
-- * Cada cambio de precio queda en price_changes.
-- Montos en céntimos. IGV 18 % incluido en los precios.

-- ───────────────────────── Columnas nuevas ─────────────────────────

alter table products
  add column category text,
  add column min_stock numeric(12, 3) not null default 0 check (min_stock >= 0),
  add column plu text unique check (plu ~ '^\d{4,6}$'),
  add constraint products_plu_only_kg check (plu is null or unit = 'kg'),
  add constraint products_stock_3_decimals check (stock = round(stock, 3));

alter table sales
  add column cashier_name text not null default '', -- copia del nombre para el ticket y el historial
  add column gross_cents integer not null default 0, -- antes de descuentos
  add column discount_kind text check (discount_kind in ('amount', 'percent')),
  add column discount_value numeric(12, 2),
  add column discount_reason text,
  add column discount_cents integer not null default 0 check (discount_cents >= 0),
  add column discount_by uuid references profiles (id),
  add column discount_via_pin boolean not null default false,
  add column voided_via_pin boolean not null default false;

alter table sale_items
  add column line_no integer not null default 0, -- orden en que se escaneó (como en la app)
  add column unit text not null default 'und' check (unit in ('und', 'kg')),
  add column discount_kind text check (discount_kind in ('amount', 'percent')),
  add column discount_value numeric(12, 2),
  add column discount_reason text,
  add column discount_cents integer not null default 0 check (discount_cents >= 0),
  add constraint sale_items_one_per_product unique (sale_id, product_id);

-- Los movimientos de la carga inicial (seed) no tienen usuario.
alter table stock_movements alter column user_id drop not null;

-- ───────────────────────── Tablas nuevas ─────────────────────────

create table sale_returns (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales (id) on delete restrict,
  created_at timestamptz not null default now(),
  reason text not null,
  refund_method payment_method not null,
  refund_cents integer not null check (refund_cents >= 0),
  user_id uuid not null references profiles (id),
  via_pin boolean not null default false
);

create table sale_return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references sale_returns (id) on delete restrict,
  product_id uuid not null references products (id),
  name text not null,
  quantity numeric(12, 3) not null check (quantity > 0),
  amount_cents integer not null check (amount_cents >= 0)
);

-- Una sola fila con la marca y la configuración (Admin › Configuración y Apariencia).
create table settings (
  id boolean primary key default true check (id),
  business_name text not null default 'Mi Tienda',
  ruc text not null default '',
  address text not null default '',
  phone text not null default '',
  ticket_footer text not null default '¡Gracias por su compra!',
  currency text not null default 'PEN' check (currency = 'PEN'),
  theme jsonb not null default '{}', -- colores (src/domain/theme.ts)
  typography jsonb not null default '{}', -- fuente y tamaño (src/domain/typography.ts)
  scale jsonb not null default '{}', -- etiquetas de balanza (src/domain/scale.ts)
  logo_url text, -- archivo en el bucket "branding"
  allow_negative_stock boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles (id)
);
insert into settings default values;

-- El hash del PIN de administrador no lo puede leer nadie desde la app (sin políticas de lectura).
create table admin_secrets (
  id boolean primary key default true check (id),
  pin_hash text -- bcrypt (pgcrypto). null = aún sin PIN: entonces solo un admin con sesión puede autorizar.
);
insert into admin_secrets default values;

create table price_changes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products (id),
  old_price_cents integer not null,
  new_price_cents integer not null,
  user_id uuid references profiles (id),
  created_at timestamptz not null default now()
);

create index on sale_returns (sale_id);
create index on sale_returns (created_at desc);
create index on sale_return_items (return_id);
create index on price_changes (product_id, created_at desc);

-- ───────────────────────── Roles ─────────────────────────

create or replace function app_role() returns user_role
language sql stable security definer set search_path = public, pg_temp as $$
  select role from profiles where id = auth.uid()
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(app_role() = 'admin', false)
$$;

create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app_role() is not null
$$;

-- Cada usuario nuevo de Supabase Auth recibe un perfil de cajero; un admin luego cambia su rol.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into profiles (id, display_name, role)
  values (new.id, coalesce(nullif(split_part(coalesce(new.email, ''), '@', 1), ''), 'Cajero'), 'cajero')
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

-- Un cajero no puede cambiarse el rol a sí mismo, ni nadie dejar la tienda sin administradores.
-- Corre con el rol de quien llama: desde la app es "authenticated"; desde el editor SQL de Supabase
-- (dueño del proyecto) se puede nombrar al primer administrador.
create or replace function profiles_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.role is distinct from old.role and current_user in ('authenticated', 'anon') and not is_admin() then
    raise exception 'Solo un administrador cambia roles';
  end if;
  if old.role = 'admin' and new.role <> 'admin' and not exists (select 1 from profiles where role = 'admin' and id <> old.id) then
    raise exception 'Debe quedar al menos un administrador';
  end if;
  return new;
end;
$$;
create trigger profiles_guard before update on profiles for each row execute function profiles_guard();

-- ───────────────────────── PIN de administrador ─────────────────────────

create or replace function set_admin_pin(p_pin text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if not is_admin() then raise exception 'Solo un administrador cambia el PIN'; end if;
  if p_pin !~ '^\d{4,8}$' then raise exception 'El PIN debe tener de 4 a 8 dígitos'; end if;
  update admin_secrets set pin_hash = crypt(p_pin, gen_salt('bf'));
end;
$$;

-- ¿Este paso lo autoriza un admin (con su sesión) o el PIN? Devuelve true si se usó el PIN.
create or replace function pos_authorize(p_pin text, p_what text) returns boolean
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_hash text;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if is_admin() then return false; end if;
  select pin_hash into v_hash from admin_secrets;
  if v_hash is null or p_pin is null or crypt(p_pin, v_hash) <> v_hash then
    raise exception '% requiere el PIN de administrador', p_what;
  end if;
  return true;
end;
$$;

-- ───────────────────────── Stock solo por movimientos ─────────────────────────

-- Las funciones de abajo encienden pos.via_movement dentro de su transacción.
-- Un update directo a products.stock (o un producto nuevo con stock) se rechaza.
create or replace function products_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('pos.via_movement', true), '') <> 'on' then
    if tg_op = 'INSERT' and new.stock <> 0 then
      raise exception 'El stock inicial se carga con add_stock_movement';
    elsif tg_op = 'UPDATE' and new.stock <> old.stock then
      raise exception 'El stock solo cambia con movimientos';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    if new.price_cents <> old.price_cents then
      insert into price_changes (product_id, old_price_cents, new_price_cents, user_id)
      values (old.id, old.price_cents, new.price_cents, auth.uid());
    end if;
  end if;
  return new;
end;
$$;
create trigger products_guard before insert or update on products for each row execute function products_guard();

-- Mueve stock de un producto y deja el movimiento. Uso interno (no se expone a la app).
create or replace function pos_move_stock(p_product uuid, p_type movement_type, p_qty numeric, p_sale uuid, p_note text)
returns products
language plpgsql security definer set search_path = public, pg_temp as $$
declare p products;
begin
  perform set_config('pos.via_movement', 'on', true);
  update products set stock = round(stock + p_qty, 3) where id = p_product returning * into p;
  if not found then raise exception 'Producto no encontrado'; end if;
  insert into stock_movements (product_id, type, quantity, stock_after, sale_id, note, user_id)
  values (p_product, p_type, round(p_qty, 3), p.stock, p_sale, p_note, auth.uid());
  perform set_config('pos.via_movement', 'off', true);
  return p;
end;
$$;

-- Ingreso de mercadería (purchase) o ajuste por conteo (adjustment). Solo admin.
create or replace function add_stock_movement(p_product_id uuid, p_type movement_type, p_quantity numeric, p_note text default null)
returns stock_movements
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p products;
  m stock_movements;
begin
  if not is_admin() then raise exception 'Solo un administrador mueve stock a mano'; end if;
  if p_type not in ('purchase', 'adjustment') then raise exception 'Tipo de movimiento no permitido: %', p_type; end if;
  if p_quantity is null or p_quantity = 0 or p_quantity <> round(p_quantity, 3) then raise exception 'Cantidad inválida'; end if;
  if p_type = 'purchase' and p_quantity < 0 then raise exception 'Un ingreso debe ser positivo'; end if;
  select * into p from products where id = p_product_id for update;
  if not found then raise exception 'Producto no encontrado'; end if;
  if p.unit = 'und' and p_quantity <> trunc(p_quantity) then raise exception 'Este producto se cuenta en unidades enteras'; end if;
  if p_type = 'adjustment' and nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'Escribe el motivo del ajuste'; end if;
  perform pos_move_stock(p_product_id, p_type, p_quantity, null, nullif(trim(coalesce(p_note, '')), ''));
  select * into m from stock_movements where product_id = p_product_id order by created_at desc, id desc limit 1;
  return m;
end;
$$;

-- ───────────────────────── Validaciones compartidas ─────────────────────────

create or replace function pos_valid_ruc(p text) returns boolean
language plpgsql immutable as $$
declare
  w int[] := array[5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  s int := 0;
  c int;
begin
  if p !~ '^(10|15|17|20)\d{9}$' then return false; end if;
  for i in 1..10 loop s := s + w[i] * substr(p, i, 1)::int; end loop;
  c := 11 - (s % 11);
  if c = 10 then c := 0; elsif c = 11 then c := 1; end if;
  return c = substr(p, 11, 1)::int;
end;
$$;

-- Descuento sobre una base: mismo cálculo y mismos mensajes que src/domain/discount.ts.
create or replace function pos_discount_cents(p jsonb, p_base integer) returns integer
language plpgsql immutable as $$
declare
  v_kind text := p->>'kind';
  v_value numeric := (p->>'value')::numeric;
  v_reason text := trim(coalesce(p->>'reason', ''));
begin
  if length(v_reason) < 3 then raise exception 'Escribe el motivo del descuento'; end if;
  if length(v_reason) > 120 then raise exception 'El motivo es muy largo (máx. 120)'; end if;
  if v_kind = 'percent' then
    if v_value is null or v_value <= 0 or v_value > 100 or v_value <> round(v_value, 2) then raise exception 'El porcentaje debe estar entre 0 y 100'; end if;
    return least(p_base, round(p_base * v_value / 100)::integer);
  elsif v_kind = 'amount' then
    if v_value is null or v_value <= 0 or v_value <> trunc(v_value) then raise exception 'Monto de descuento inválido'; end if;
    if v_value > p_base then raise exception 'El descuento no puede ser mayor que el importe'; end if;
    return v_value::integer;
  end if;
  raise exception 'Tipo de descuento inválido';
end;
$$;

-- ───────────────────────── Venta ─────────────────────────

drop function register_sale(jsonb, jsonb, jsonb, boolean);

-- Registra una venta completa en una sola transacción.
-- p_lines:         [{"product_id": uuid, "quantity": number, "discount": {"kind","value","reason"}?}]
-- p_payments:      [{"method": text, "amount_cents": int, "received_cents": int?, "change_cents": int?, "reference": text?}]
-- p_customer:      {"doc_type": "DNI"|"CE"|"RUC", "doc_number": text, "name": text?} o null
-- p_sale_discount: {"kind": "amount"|"percent", "value": number, "reason": text} o null
-- p_admin_pin:     solo si hay descuentos y quien vende no es admin.
create or replace function register_sale(
  p_lines jsonb,
  p_payments jsonb,
  p_customer jsonb default null,
  p_sale_discount jsonb default null,
  p_admin_pin text default null
) returns sales
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_sale sales;
  v_customer_id uuid;
  v_gross integer := 0;
  v_line_disc integer := 0;
  v_sale_disc integer := 0;
  v_total integer;
  v_paid integer;
  v_sub integer;
  v_via_pin boolean := false;
  v_has_disc boolean;
  v_allow_negative boolean;
  v_doc text;
  v_num text;
  v_name text;
  r record;
  p products;
begin
  if not is_staff() then raise exception 'Usuario sin perfil en la tienda'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'El carrito está vacío'; end if;
  if jsonb_typeof(p_payments) is distinct from 'array' or jsonb_array_length(p_payments) = 0 then raise exception 'Falta el medio de pago'; end if;
  select allow_negative_stock into v_allow_negative from settings;

  -- Junta líneas repetidas, en el orden en que aparecieron por primera vez.
  drop table if exists pg_temp.pos_lines;
  create temp table pos_lines on commit drop as
  select (l->>'product_id')::uuid as product_id,
         round(sum((l->>'quantity')::numeric), 3) as qty,
         min(o) as ord,
         count(*) as n,
         (array_agg(l->'discount') filter (where jsonb_typeof(l->'discount') = 'object'))[1] as discount,
         count(*) filter (where jsonb_typeof(l->'discount') = 'object') as n_disc,
         bool_or((l->>'quantity')::numeric <= 0) as bad_qty,
         0::integer as gross, 0::integer as disc, ''::text as name
  from jsonb_array_elements(p_lines) with ordinality as t(l, o)
  group by 1;

  v_has_disc := exists (select 1 from pos_lines where discount is not null) or jsonb_typeof(p_sale_discount) = 'object';
  if v_has_disc then v_via_pin := pos_authorize(p_admin_pin, 'Un descuento'); end if;

  -- Bloquea los productos (en orden, para evitar bloqueos cruzados), valida y calcula con el catálogo.
  for r in select * from pos_lines order by product_id loop
    if r.bad_qty or r.qty <= 0 then raise exception 'Cantidad inválida'; end if;
    if r.n > 1 and r.n_disc > 0 then raise exception 'Producto repetido con descuento: júntalo en una sola línea'; end if;
    select * into p from products where id = r.product_id and active for update;
    if not found then raise exception 'Producto no disponible: %', r.product_id; end if;
    if p.unit = 'und' and r.qty <> trunc(r.qty) then raise exception '% se vende por unidades enteras', p.name; end if;
    if not v_allow_negative and p.stock < r.qty then raise exception 'Stock insuficiente de "%" (hay %)', p.name, p.stock; end if;
    update pos_lines set gross = round(p.price_cents * r.qty)::integer, name = p.name where product_id = r.product_id;
  end loop;
  for r in select * from pos_lines where discount is not null loop
    begin
      update pos_lines set disc = pos_discount_cents(r.discount, r.gross) where product_id = r.product_id;
    exception when raise_exception then
      raise exception '%: %', r.name, sqlerrm;
    end;
  end loop;

  select coalesce(sum(gross), 0), coalesce(sum(disc), 0) into v_gross, v_line_disc from pos_lines;
  if jsonb_typeof(p_sale_discount) = 'object' then
    begin
      v_sale_disc := pos_discount_cents(p_sale_discount, v_gross - v_line_disc);
    exception when raise_exception then
      raise exception 'Descuento a la venta: %', sqlerrm;
    end;
  end if;
  v_total := v_gross - v_line_disc - v_sale_disc;

  -- Cliente: mismas reglas que src/domain/customer.ts.
  if jsonb_typeof(p_customer) = 'object' then
    v_doc := p_customer->>'doc_type';
    v_num := trim(coalesce(p_customer->>'doc_number', ''));
    v_name := nullif(trim(coalesce(p_customer->>'name', '')), '');
    if v_doc = 'DNI' and v_num !~ '^\d{8}$' then raise exception 'El DNI debe tener 8 dígitos';
    elsif v_doc = 'CE' and v_num !~ '^[A-Za-z0-9]{6,12}$' then raise exception 'El carné de extranjería debe tener de 6 a 12 caracteres';
    elsif v_doc = 'RUC' and not pos_valid_ruc(v_num) then raise exception 'RUC inválido (11 dígitos, empieza en 10, 15, 17 o 20)';
    elsif v_doc not in ('DNI', 'CE', 'RUC') or v_doc is null then raise exception 'Tipo de documento inválido';
    end if;
    if v_total > 70000 and v_name is null then raise exception 'Ventas mayores a S/ 700.00 requieren el nombre del cliente'; end if;
    insert into customers (doc_type, doc_number, name) values (v_doc::doc_type, v_num, v_name)
    on conflict (doc_type, doc_number) do update set name = coalesce(excluded.name, customers.name)
    returning id into v_customer_id;
  elsif v_total > 70000 then
    raise exception 'Ventas mayores a S/ 700.00 requieren documento y nombre del cliente';
  end if;

  -- Pagos: montos positivos, a lo más una línea de efectivo, vuelto solo en efectivo, suma exacta.
  if exists (select 1 from jsonb_array_elements(p_payments) x where coalesce((x->>'amount_cents')::integer, 0) <= 0) then raise exception 'Monto de pago inválido'; end if;
  if (select count(*) from jsonb_array_elements(p_payments) x where x->>'method' = 'efectivo') > 1 then raise exception 'Usa una sola línea de efectivo'; end if;
  if exists (select 1 from jsonb_array_elements(p_payments) x where x->>'method' <> 'efectivo' and (x ? 'received_cents' or x ? 'change_cents') and coalesce((x->>'change_cents')::integer, 0) <> 0) then raise exception 'Solo el efectivo da vuelto'; end if;
  if exists (select 1 from jsonb_array_elements(p_payments) x where x->>'method' = 'efectivo' and x ? 'received_cents' and (x->>'received_cents')::integer - (x->>'amount_cents')::integer <> coalesce((x->>'change_cents')::integer, 0)) then raise exception 'El vuelto no cuadra con lo recibido'; end if;
  select sum((x->>'amount_cents')::integer) into v_paid from jsonb_array_elements(p_payments) x;
  if v_paid <> v_total then raise exception 'Los pagos no cubren el total exacto'; end if;

  v_sub := round(v_total / 1.18)::integer;
  insert into sales (cashier_id, cashier_name, customer_id, gross_cents, subtotal_cents, tax_cents, total_cents,
                     discount_kind, discount_value, discount_reason, discount_cents, discount_by, discount_via_pin)
  select auth.uid(), (select display_name from profiles where id = auth.uid()), v_customer_id, v_gross, v_sub, v_total - v_sub, v_total,
         p_sale_discount->>'kind', (p_sale_discount->>'value')::numeric, trim(p_sale_discount->>'reason'), v_sale_disc,
         case when v_has_disc then auth.uid() end, v_via_pin
  returning * into v_sale;

  for r in select * from pos_lines order by ord loop
    p := pos_move_stock(r.product_id, 'sale', -r.qty, v_sale.id, 'Venta #' || v_sale.number);
    insert into sale_items (sale_id, line_no, product_id, barcode, name, unit, unit_price_cents, quantity, line_total_cents,
                            discount_kind, discount_value, discount_reason, discount_cents)
    values (v_sale.id, r.ord, p.id, p.barcode, p.name, p.unit, p.price_cents, r.qty, r.gross,
            r.discount->>'kind', (r.discount->>'value')::numeric, trim(r.discount->>'reason'), r.disc);
  end loop;

  insert into payments (sale_id, method, amount_cents, received_cents, change_cents, reference)
  select v_sale.id, (x->>'method')::payment_method, (x->>'amount_cents')::integer,
         (x->>'received_cents')::integer, (x->>'change_cents')::integer, nullif(trim(coalesce(x->>'reference', '')), '')
  from jsonb_array_elements(p_payments) x;

  return v_sale;
end;
$$;

-- Lo que de verdad se cobró por línea: importe − su descuento − su parte del descuento de la venta
-- (repartido por importe con el método del resto mayor, igual que allocate() en la app).
create or replace function sale_item_paid(p_sale_id uuid)
returns table (product_id uuid, name text, quantity numeric, paid_cents integer)
language sql stable security definer set search_path = public, pg_temp as $$
  with base as (
    select i.product_id, i.name, i.quantity, i.line_no, i.line_total_cents - i.discount_cents as w, s.discount_cents as sd
    from sale_items i join sales s on s.id = i.sale_id
    where i.sale_id = p_sale_id
  ), raw as (
    select *, case when sum(w) over () > 0 then sd::numeric * w / sum(w) over () else 0 end as share from base
  ), floored as (
    select *, floor(share)::integer as f, share - floor(share) as rem from raw
  ), ranked as (
    select *, row_number() over (order by rem desc, line_no) as rk, sd - sum(f) over () as leftover from floored
  )
  select product_id, name, quantity, (w - f - case when rk <= leftover then 1 else 0 end)::integer
  from ranked order by line_no
$$;

-- Unidades que aún se pueden devolver de cada producto de la venta.
create or replace function sale_returnable(p_sale_id uuid)
returns table (product_id uuid, sold numeric, left_qty numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select i.product_id, i.quantity,
         round(i.quantity - coalesce((select sum(ri.quantity) from sale_return_items ri join sale_returns r on r.id = ri.return_id
                                       where r.sale_id = p_sale_id and ri.product_id = i.product_id), 0), 3)
  from sale_items i where i.sale_id = p_sale_id
$$;

-- Devolución parcial: reingresa stock y reembolsa lo pagado (con descuentos), acumulado para cuadrar al céntimo.
-- p_lines: [{"product_id": uuid, "quantity": number}]
create or replace function return_items(p_sale_id uuid, p_lines jsonb, p_reason text, p_refund_method payment_method, p_admin_pin text default null)
returns sale_returns
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_sale sales;
  v_ret sale_returns;
  v_via_pin boolean;
  v_reason text := trim(coalesce(p_reason, ''));
  v_total integer := 0;
  v_amount integer;
  v_before numeric;
  r record;
  i record;
begin
  v_via_pin := pos_authorize(p_admin_pin, 'Una devolución');
  if length(v_reason) < 3 then raise exception 'Escribe el motivo de la devolución'; end if;
  if length(v_reason) > 200 then raise exception 'El motivo es muy largo (máx. 200 caracteres)'; end if;
  select * into v_sale from sales where id = p_sale_id for update;
  if not found then raise exception 'Venta no encontrada'; end if;
  if v_sale.status <> 'completed' then raise exception 'Solo se puede devolver de una venta vigente'; end if;

  insert into sale_returns (sale_id, reason, refund_method, refund_cents, user_id, via_pin)
  values (p_sale_id, v_reason, p_refund_method, 0, auth.uid(), v_via_pin) returning * into v_ret;

  for r in
    select (l->>'product_id')::uuid as product_id, round(sum((l->>'quantity')::numeric), 3) as qty
    from jsonb_array_elements(coalesce(p_lines, '[]')) l group by 1 order by 1
  loop
    if r.qty = 0 then continue; end if;
    select pd.name, pd.paid_cents, rq.sold, rq.left_qty into i
    from sale_item_paid(p_sale_id) pd join sale_returnable(p_sale_id) rq using (product_id)
    where pd.product_id = r.product_id;
    if not found then raise exception 'Ese producto no está en la venta'; end if;
    if r.qty < 0 then raise exception 'Cantidad inválida para %', i.name; end if;
    if r.qty > i.left_qty then raise exception 'De % solo se pueden devolver %', i.name, i.left_qty; end if;
    v_before := i.sold - i.left_qty;
    v_amount := round(i.paid_cents * (v_before + r.qty) / i.sold)::integer - round(i.paid_cents * v_before / i.sold)::integer;
    insert into sale_return_items (return_id, product_id, name, quantity, amount_cents) values (v_ret.id, r.product_id, i.name, r.qty, v_amount);
    perform pos_move_stock(r.product_id, 'return', r.qty, p_sale_id, 'Devolución venta #' || v_sale.number || ': ' || v_reason);
    v_total := v_total + v_amount;
  end loop;
  if not exists (select 1 from sale_return_items where return_id = v_ret.id) then raise exception 'Indica qué unidades se devuelven'; end if;

  update sale_returns set refund_cents = v_total where id = v_ret.id returning * into v_ret;
  return v_ret;
end;
$$;

-- Anular: devuelve al stock lo que no se había devuelto y marca la venta. No se borra nada.
create or replace function void_sale(p_sale_id uuid, p_reason text, p_admin_pin text default null)
returns sales
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_sale sales;
  v_via_pin boolean;
  v_reason text := trim(coalesce(p_reason, ''));
  r record;
begin
  v_via_pin := pos_authorize(p_admin_pin, 'Anular una venta');
  if length(v_reason) < 3 then raise exception 'Escribe el motivo de la anulación'; end if;
  if length(v_reason) > 200 then raise exception 'El motivo es muy largo (máx. 200 caracteres)'; end if;
  select * into v_sale from sales where id = p_sale_id for update;
  if not found then raise exception 'Venta no encontrada'; end if;
  if v_sale.status = 'voided' then raise exception 'La venta #% ya estaba anulada', v_sale.number; end if;
  for r in select * from sale_returnable(p_sale_id) where left_qty > 0 order by product_id loop
    perform pos_move_stock(r.product_id, 'void', r.left_qty, p_sale_id, 'Anulación venta #' || v_sale.number || ': ' || v_reason);
  end loop;
  update sales set status = 'voided', voided_at = now(), voided_by = auth.uid(), void_reason = v_reason, voided_via_pin = v_via_pin
  where id = p_sale_id returning * into v_sale;
  return v_sale;
end;
$$;

-- ───────────────────────── Cierre diario ─────────────────────────
-- Día local de Lima. security_invoker: cada quien ve solo lo que su RLS le deja ver.

create view daily_sales with (security_invoker = true) as
select (s.created_at at time zone 'America/Lima')::date as day,
       count(*) filter (where s.status = 'completed') as sales_count,
       coalesce(sum(s.total_cents) filter (where s.status = 'completed'), 0) as gross_cents,
       count(*) filter (where s.status = 'completed' and (s.discount_cents > 0 or exists (select 1 from sale_items i where i.sale_id = s.id and i.discount_cents > 0)))
         as discounted_count,
       coalesce(sum(s.discount_cents + (select coalesce(sum(i.discount_cents), 0) from sale_items i where i.sale_id = s.id)) filter (where s.status = 'completed'), 0)
         as discount_cents,
       count(*) filter (where s.status = 'voided') as voided_count,
       coalesce(sum(s.total_cents) filter (where s.status = 'voided'), 0) as voided_cents
from sales s
group by 1;

-- Entradas y reembolsos por medio de pago (las devoluciones cuentan el día en que se hicieron).
create view daily_payments with (security_invoker = true) as
with ins as (
  select (s.created_at at time zone 'America/Lima')::date as day, p.method, sum(p.amount_cents) as in_cents
  from payments p join sales s on s.id = p.sale_id where s.status = 'completed' group by 1, 2
), outs as (
  select (r.created_at at time zone 'America/Lima')::date as day, r.refund_method as method, sum(r.refund_cents) as refund_cents
  from sale_returns r group by 1, 2
)
select coalesce(ins.day, outs.day) as day, coalesce(ins.method, outs.method) as method,
       coalesce(in_cents, 0) as in_cents, coalesce(refund_cents, 0) as refund_cents,
       coalesce(in_cents, 0) - coalesce(refund_cents, 0) as net_cents
from ins full join outs on ins.day = outs.day and ins.method = outs.method;

-- ───────────────────────── RLS ─────────────────────────
-- Lectura: personal de la tienda. Escritura directa: solo admin en productos, configuración y perfiles.
-- Ventas, devoluciones, anulaciones y movimientos se escriben solo con las funciones de arriba.

alter table sale_returns enable row level security;
alter table sale_return_items enable row level security;
alter table settings enable row level security;
alter table admin_secrets enable row level security;
alter table price_changes enable row level security;

create policy "perfil propio o admin" on profiles for select to authenticated using (id = auth.uid() or is_admin());
create policy "admin edita perfiles" on profiles for update to authenticated using (is_admin()) with check (is_admin());

create policy "personal lee productos" on products for select to authenticated using (is_staff());
create policy "admin crea productos" on products for insert to authenticated with check (is_admin());
create policy "admin edita productos" on products for update to authenticated using (is_admin()) with check (is_admin());

create policy "personal lee clientes" on customers for select to authenticated using (is_staff());
create policy "personal lee ventas" on sales for select to authenticated using (is_staff());
create policy "personal lee líneas" on sale_items for select to authenticated using (is_staff());
create policy "personal lee pagos" on payments for select to authenticated using (is_staff());
create policy "personal lee movimientos" on stock_movements for select to authenticated using (is_staff());
create policy "personal lee devoluciones" on sale_returns for select to authenticated using (is_staff());
create policy "personal lee líneas devueltas" on sale_return_items for select to authenticated using (is_staff());

create policy "personal lee configuración" on settings for select to authenticated using (is_staff());
create policy "admin edita configuración" on settings for update to authenticated using (is_admin()) with check (is_admin());

create policy "admin lee cambios de precio" on price_changes for select to authenticated using (is_admin());
-- admin_secrets: sin políticas a propósito (nadie lo lee ni escribe desde la app; solo set_admin_pin).

revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke select on admin_secrets from authenticated;
grant insert, update on products to authenticated;
grant update on settings to authenticated;
grant update (display_name, role) on profiles to authenticated;

-- Funciones: solo las de la app se pueden llamar; las internas quedan cerradas.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function register_sale(jsonb, jsonb, jsonb, jsonb, text) to authenticated;
grant execute on function return_items(uuid, jsonb, text, payment_method, text) to authenticated;
grant execute on function void_sale(uuid, text, text) to authenticated;
grant execute on function add_stock_movement(uuid, movement_type, numeric, text) to authenticated;
grant execute on function set_admin_pin(text) to authenticated;
grant execute on function sale_item_paid(uuid) to authenticated;
grant execute on function sale_returnable(uuid) to authenticated;
grant execute on function is_admin() to authenticated;
grant execute on function is_staff() to authenticated;
grant execute on function app_role() to authenticated;

-- ───────────────────────── Storage: logo ─────────────────────────
-- Bucket público de lectura (el logo sale en el ticket); solo un admin sube o cambia archivos.
-- Sin SVG: puede llevar código; la app ya reduce el logo a PNG.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 524288, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "admin sube logo" on storage.objects for insert to authenticated with check (bucket_id = 'branding' and is_admin());
create policy "admin cambia logo" on storage.objects for update to authenticated using (bucket_id = 'branding' and is_admin()) with check (bucket_id = 'branding' and is_admin());
create policy "admin borra logo" on storage.objects for delete to authenticated using (bucket_id = 'branding' and is_admin());
