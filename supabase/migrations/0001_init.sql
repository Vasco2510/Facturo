-- Esquema inicial de la caja POS para Supabase (Postgres).
-- Estado: BORRADOR, aún no ejecutado contra una base real (ver BACKLOG, bloque de Supabase).
-- Montos en céntimos (integer). Precios con IGV incluido.

create extension if not exists pgcrypto; -- en Supabase ya existe en el esquema extensions: no hace nada

-- Supabase trae privilegios por defecto que dan TODO a anon y authenticated sobre cada tabla, secuencia y función
-- nueva de public (para que la API las vea apenas se crean). Estas migraciones dan los permisos a mano, tabla por
-- tabla y función por función (un `revoke ... from public` no quita esos grants explícitos), así que se quitan aquí:
-- desde ahora lo nuevo nace cerrado, como en el Postgres de las pruebas. service_role (solo servidor) los conserva.
-- tests/00_supabase_stub.sql imita esos privilegios para que las pruebas lo comprueben.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

create type user_role as enum ('admin', 'cajero');
create type doc_type as enum ('DNI', 'CE', 'RUC');
create type payment_method as enum ('efectivo', 'tarjeta', 'yape', 'plin', 'transferencia');
create type movement_type as enum ('sale', 'purchase', 'adjustment', 'return', 'void');
create type sale_status as enum ('completed', 'voided');

create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  role user_role not null default 'cajero',
  created_at timestamptz not null default now()
);

create table products (
  id uuid primary key default gen_random_uuid(),
  barcode text not null unique,
  name text not null,
  price_cents integer not null check (price_cents >= 0),
  cost_cents integer check (cost_cents >= 0),
  stock numeric(12, 3) not null default 0, -- solo cambia vía stock_movements
  unit text not null default 'und' check (unit in ('und', 'kg')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table customers (
  id uuid primary key default gen_random_uuid(),
  doc_type doc_type not null,
  doc_number text not null,
  name text,
  created_at timestamptz not null default now(),
  unique (doc_type, doc_number)
);

create sequence sale_number_seq;

create table sales (
  id uuid primary key default gen_random_uuid(),
  number bigint not null unique default nextval('sale_number_seq'),
  created_at timestamptz not null default now(),
  cashier_id uuid not null references profiles (id),
  customer_id uuid references customers (id),
  subtotal_cents integer not null,
  tax_cents integer not null,
  total_cents integer not null check (total_cents >= 0),
  status sale_status not null default 'completed',
  voided_at timestamptz,
  voided_by uuid references profiles (id),
  void_reason text
);

create table sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales (id) on delete restrict,
  product_id uuid not null references products (id),
  barcode text not null,
  name text not null, -- copia al momento de la venta
  unit_price_cents integer not null,
  quantity numeric(12, 3) not null check (quantity > 0),
  line_total_cents integer not null
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales (id) on delete restrict,
  method payment_method not null,
  amount_cents integer not null check (amount_cents > 0),
  received_cents integer,
  change_cents integer,
  reference text
);

create table stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products (id),
  type movement_type not null,
  quantity numeric(12, 3) not null check (quantity <> 0), -- con signo
  stock_after numeric(12, 3) not null,
  sale_id uuid references sales (id),
  note text,
  user_id uuid not null references profiles (id),
  created_at timestamptz not null default now()
);

create index on sales (created_at desc);
create index on stock_movements (product_id, created_at desc);
create index on stock_movements (sale_id);

-- Registra una venta completa en una sola transacción.
-- p_lines:    [{"product_id": uuid, "quantity": number}]
-- p_payments: [{"method": text, "amount_cents": int, "received_cents": int?, "change_cents": int?, "reference": text?}]
-- p_customer: {"doc_type": text, "doc_number": text, "name": text?} o null
create or replace function register_sale(p_lines jsonb, p_payments jsonb, p_customer jsonb default null, p_allow_negative boolean default true)
returns sales
language plpgsql
security invoker
as $$
declare
  v_sale sales;
  v_customer_id uuid;
  v_total integer := 0;
  v_paid integer;
  v_sub integer;
  r record;
  p products;
begin
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then
    raise exception 'El carrito está vacío';
  end if;

  -- Bloquea los productos involucrados (en orden, para evitar deadlocks) y calcula el total.
  for r in
    select (l->>'product_id')::uuid as product_id, sum((l->>'quantity')::numeric) as qty
    from jsonb_array_elements(p_lines) l
    group by 1
    order by 1
  loop
    select * into p from products where id = r.product_id and active for update;
    if not found then raise exception 'Producto no disponible: %', r.product_id; end if;
    if r.qty <= 0 then raise exception 'Cantidad inválida'; end if;
    if not p_allow_negative and p.stock < r.qty then
      raise exception 'Stock insuficiente de "%" (hay %)', p.name, p.stock;
    end if;
    v_total := v_total + round(p.price_cents * r.qty)::integer;
  end loop;

  select coalesce(sum((x->>'amount_cents')::integer), 0) into v_paid from jsonb_array_elements(p_payments) x;
  if v_paid <> v_total then raise exception 'Los pagos no cubren el total exacto'; end if;

  if p_customer is not null then
    insert into customers (doc_type, doc_number, name)
    values ((p_customer->>'doc_type')::doc_type, p_customer->>'doc_number', nullif(p_customer->>'name', ''))
    on conflict (doc_type, doc_number) do update set name = coalesce(excluded.name, customers.name)
    returning id into v_customer_id;
  end if;
  if v_total > 70000 and (v_customer_id is null or nullif(p_customer->>'name', '') is null) then
    raise exception 'Ventas mayores a S/ 700.00 requieren documento y nombre del cliente';
  end if;

  v_sub := round(v_total / 1.18)::integer;
  insert into sales (cashier_id, customer_id, subtotal_cents, tax_cents, total_cents)
  values (auth.uid(), v_customer_id, v_sub, v_total - v_sub, v_total)
  returning * into v_sale;

  for r in
    select (l->>'product_id')::uuid as product_id, sum((l->>'quantity')::numeric) as qty
    from jsonb_array_elements(p_lines) l group by 1
  loop
    update products set stock = stock - r.qty, updated_at = now() where id = r.product_id returning * into p;
    insert into sale_items (sale_id, product_id, barcode, name, unit_price_cents, quantity, line_total_cents)
    values (v_sale.id, p.id, p.barcode, p.name, p.price_cents, r.qty, round(p.price_cents * r.qty)::integer);
    insert into stock_movements (product_id, type, quantity, stock_after, sale_id, note, user_id)
    values (p.id, 'sale', -r.qty, p.stock, v_sale.id, 'Venta #' || v_sale.number, auth.uid());
  end loop;

  insert into payments (sale_id, method, amount_cents, received_cents, change_cents, reference)
  select v_sale.id, (x->>'method')::payment_method, (x->>'amount_cents')::integer,
         (x->>'received_cents')::integer, (x->>'change_cents')::integer, x->>'reference'
  from jsonb_array_elements(p_payments) x;

  return v_sale;
end;
$$;

-- RLS: todo usuario autenticado con perfil puede leer; escrituras directas solo admin.
-- Las ventas se hacen solo vía register_sale. Las políticas completas están en 0002_roles_rls_and_ops.sql.
alter table profiles enable row level security;
alter table products enable row level security;
alter table customers enable row level security;
alter table sales enable row level security;
alter table sale_items enable row level security;
alter table payments enable row level security;
alter table stock_movements enable row level security;
