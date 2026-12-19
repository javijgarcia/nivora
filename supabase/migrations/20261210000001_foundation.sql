-- =============================================================================
-- NIVORA · Migración 0001 · Fundación (Fase 1)
-- Perfiles, preferencias, cuentas, categorías, transferencias y movimientos.
--
-- Convenciones
--   * Importes: numeric(14,2). Nunca float.
--   * Todas las tablas privadas llevan user_id y RLS activado.
--   * Integridad entre usuarios: FKs compuestas (user_id, id) para que una fila
--     NUNCA pueda apuntar a una cuenta/categoría de otro usuario, aunque falle RLS.
--   * Saldo = saldo inicial + movimientos realizados (posted) desde la fecha del
--     saldo inicial (inclusive). El saldo inicial es el saldo a primera hora de
--     ese día. Se calcula en la vista account_balances (siempre conciliable).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Tipos enumerados
-- ---------------------------------------------------------------------------
create type public.account_type as enum (
  'checking',     -- cuenta corriente
  'savings',      -- cuenta de ahorro
  'cash',         -- efectivo
  'card',         -- tarjeta
  'investment',   -- cuenta de inversión
  'other'
);

create type public.category_kind as enum ('income', 'expense');

create type public.transaction_type as enum ('income', 'expense', 'transfer');
create type public.transaction_status as enum ('posted', 'pending');
create type public.transfer_direction as enum ('out', 'in');
create type public.theme_preference as enum ('system', 'light', 'dark');

-- ---------------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles (1:1 con auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text check (display_name is null or char_length(display_name) between 1 and 80),
  locale        text not null default 'es-ES',
  timezone      text not null default 'Europe/Madrid',
  currency      char(3) not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- user_preferences
-- ---------------------------------------------------------------------------
create table public.user_preferences (
  user_id               uuid primary key references auth.users (id) on delete cascade,
  theme                 public.theme_preference not null default 'system',
  hide_balances         boolean not null default false,
  auto_hide_on_open     boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create trigger user_preferences_updated_at before update on public.user_preferences
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- dashboard_preferences (orden y visibilidad de módulos del dashboard)
-- ---------------------------------------------------------------------------
create table public.dashboard_preferences (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  layout      jsonb not null default '[
    {"id":"net_worth","visible":true},
    {"id":"accounts","visible":true},
    {"id":"monthly_summary","visible":true},
    {"id":"investments","visible":true},
    {"id":"upcoming","visible":true},
    {"id":"goals","visible":true},
    {"id":"recent_transactions","visible":true}
  ]'::jsonb check (jsonb_typeof(layout) = 'array'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger dashboard_preferences_updated_at before update on public.dashboard_preferences
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- accounts
-- ---------------------------------------------------------------------------
create table public.accounts (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name                  text not null check (char_length(btrim(name)) between 1 and 60),
  type                  public.account_type not null default 'checking',
  institution           text check (institution is null or char_length(institution) <= 60),
  icon                  text not null default 'wallet' check (char_length(icon) <= 32),
  color                 text not null default '#238B70' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  initial_balance       numeric(14,2) not null default 0
                          check (abs(initial_balance) < 1000000000000),
  initial_balance_date  date not null default current_date,
  currency              char(3) not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  is_archived           boolean not null default false,
  include_in_net_worth  boolean not null default true,
  sort_order            integer not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (user_id, id)          -- destino de FKs compuestas
);
create index accounts_user_idx on public.accounts (user_id, is_archived, sort_order);
create trigger accounts_updated_at before update on public.accounts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- categories (jerarquía de un nivel: categoría → subcategoría)
-- ---------------------------------------------------------------------------
create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  parent_id   uuid,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  kind        public.category_kind not null,
  icon        text not null default 'tag' check (char_length(icon) <= 32),
  color       text not null default '#238B70' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order  integer not null default 0,
  is_archived boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, id),
  -- la subcategoría debe ser del mismo usuario; si se borra el padre se borran las hijas
  foreign key (user_id, parent_id) references public.categories (user_id, id) on delete cascade,
  check (parent_id is null or parent_id <> id)
);
create index categories_user_idx on public.categories (user_id, kind, sort_order);
-- No dos categorías con el mismo nombre bajo el mismo padre y tipo.
create unique index categories_unique_name_idx on public.categories
  (user_id, kind, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name))
  where not is_archived;
create trigger categories_updated_at before update on public.categories
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- transfers (cabecera de un traspaso entre cuentas propias)
-- Las dos patas viven en transactions (type = 'transfer') y NO cuentan como
-- ingreso ni gasto.
-- ---------------------------------------------------------------------------
create table public.transfers (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  from_account_id  uuid not null,
  to_account_id    uuid not null,
  amount           numeric(14,2) not null check (amount > 0 and amount < 1000000000000),
  occurred_on      date not null,
  notes            text check (notes is null or char_length(notes) <= 500),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, from_account_id) references public.accounts (user_id, id) on delete restrict,
  foreign key (user_id, to_account_id)   references public.accounts (user_id, id) on delete restrict,
  check (from_account_id <> to_account_id)
);
create index transfers_user_date_idx on public.transfers (user_id, occurred_on desc);
create trigger transfers_updated_at before update on public.transfers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- transactions
--   amount siempre positivo; el signo lo da type (+ income, − expense) o, en
--   traspasos, transfer_direction (+ in, − out).
--   id lo puede generar el cliente (UUID) → sincronización offline idempotente.
-- ---------------------------------------------------------------------------
create table public.transactions (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id          uuid not null,
  category_id         uuid,
  type                public.transaction_type not null,
  status              public.transaction_status not null default 'posted',
  amount              numeric(14,2) not null check (amount > 0 and amount < 1000000000000),
  description         text not null default '' check (char_length(description) <= 200),
  notes               text check (notes is null or char_length(notes) <= 1000),
  occurred_on         date not null,
  transfer_id         uuid,
  transfer_direction  public.transfer_direction,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  foreign key (user_id, account_id)  references public.accounts (user_id, id)   on delete restrict,
  foreign key (user_id, category_id) references public.categories (user_id, id) on delete set null (category_id),
  foreign key (user_id, transfer_id) references public.transfers (user_id, id)  on delete cascade,
  -- coherencia de traspasos: los traspasos tienen transfer_id+dirección, no categoría
  check (
    (type = 'transfer' and transfer_id is not null and transfer_direction is not null and category_id is null)
    or
    (type <> 'transfer' and transfer_id is null and transfer_direction is null)
  )
);
create index transactions_user_date_idx    on public.transactions (user_id, occurred_on desc, created_at desc);
create index transactions_account_date_idx on public.transactions (account_id, occurred_on desc);
create index transactions_category_idx     on public.transactions (category_id) where category_id is not null;
create index transactions_transfer_idx     on public.transactions (transfer_id) where transfer_id is not null;
create trigger transactions_updated_at before update on public.transactions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Vista de saldos (security_invoker → respeta RLS del usuario que consulta)
-- ---------------------------------------------------------------------------
create view public.account_balances with (security_invoker = true) as
select
  a.id        as account_id,
  a.user_id,
  a.currency,
  a.initial_balance
    + coalesce(sum(
        case
          when t.id is null                                   then 0
          when t.type = 'income'                              then  t.amount
          when t.type = 'expense'                             then -t.amount
          when t.type = 'transfer' and t.transfer_direction = 'in'  then  t.amount
          when t.type = 'transfer' and t.transfer_direction = 'out' then -t.amount
        end
      ), 0)     as balance
from public.accounts a
left join public.transactions t
  on  t.account_id = a.id
  and t.user_id    = a.user_id
  and t.status     = 'posted'
  and t.occurred_on >= a.initial_balance_date
group by a.id, a.user_id, a.currency, a.initial_balance;

-- ---------------------------------------------------------------------------
-- RPC: crear traspaso (atómico, idempotente por id)
--   Inserta cabecera + 2 patas en una sola transacción. Si el id ya existe
--   devuelve el existente sin duplicar (reintentos offline seguros).
--   SECURITY INVOKER: RLS sigue aplicando.
-- ---------------------------------------------------------------------------
create or replace function public.create_transfer(
  p_id               uuid,
  p_from_account_id  uuid,
  p_to_account_id    uuid,
  p_amount           numeric,
  p_occurred_on      date,
  p_description      text default '',
  p_notes            text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if exists (select 1 from public.transfers where id = p_id and user_id = v_user) then
    return p_id;
  end if;

  insert into public.transfers (id, user_id, from_account_id, to_account_id, amount, occurred_on, notes)
  values (p_id, v_user, p_from_account_id, p_to_account_id, p_amount, p_occurred_on, p_notes);

  insert into public.transactions
    (user_id, account_id, type, amount, description, occurred_on, transfer_id, transfer_direction)
  values
    (v_user, p_from_account_id, 'transfer', p_amount, coalesce(p_description, ''), p_occurred_on, p_id, 'out'),
    (v_user, p_to_account_id,   'transfer', p_amount, coalesce(p_description, ''), p_occurred_on, p_id, 'in');

  return p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Alta de usuario: perfil + preferencias + categorías iniciales
-- ---------------------------------------------------------------------------
create or replace function public.seed_default_categories(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.categories (user_id, name, kind, icon, color, sort_order) values
    (p_user, 'Alimentación',  'expense', 'shopping-basket', '#238B70', 10),
    (p_user, 'Transporte',    'expense', 'car',             '#3B82A0', 20),
    (p_user, 'Vivienda',      'expense', 'home',            '#7A6FB0', 30),
    (p_user, 'Restaurantes',  'expense', 'utensils',        '#D98A4B', 40),
    (p_user, 'Ocio',          'expense', 'ticket',          '#C65F8A', 50),
    (p_user, 'Salud',         'expense', 'heart-pulse',     '#E76F6F', 60),
    (p_user, 'Deporte',       'expense', 'dumbbell',        '#4BA37A', 70),
    (p_user, 'Compras',       'expense', 'shopping-bag',    '#B58A3C', 80),
    (p_user, 'Suscripciones', 'expense', 'repeat',          '#5B7FBF', 90),
    (p_user, 'Educación',     'expense', 'graduation-cap',  '#8A6FBF', 100),
    (p_user, 'Viajes',        'expense', 'plane',           '#3AA6A0', 110),
    (p_user, 'Otros',         'expense', 'tag',             '#7A8F96', 120),
    (p_user, 'Nómina',                 'income', 'briefcase',    '#238B70', 10),
    (p_user, 'Comisiones',             'income', 'percent',      '#3AA6A0', 20),
    (p_user, 'Actividad profesional',  'income', 'laptop',       '#4BA37A', 30),
    (p_user, 'Inversiones',            'income', 'trending-up',  '#5B7FBF', 40),
    (p_user, 'Intereses',              'income', 'piggy-bank',   '#B58A3C', 50),
    (p_user, 'Otros ingresos',         'income', 'tag',          '#7A8F96', 60);
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''));
  insert into public.user_preferences (user_id) values (new.id);
  insert into public.dashboard_preferences (user_id) values (new.id);
  perform public.seed_default_categories(new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles              enable row level security;
alter table public.user_preferences      enable row level security;
alter table public.dashboard_preferences enable row level security;
alter table public.accounts              enable row level security;
alter table public.categories            enable row level security;
alter table public.transfers             enable row level security;
alter table public.transactions          enable row level security;

-- profiles: el usuario ve y edita solo su fila (se crea por trigger; no se borra a mano)
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- preferencias: select + update (se crean por trigger)
create policy user_preferences_select on public.user_preferences for select to authenticated
  using (user_id = (select auth.uid()));
create policy user_preferences_update on public.user_preferences for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy dashboard_preferences_select on public.dashboard_preferences for select to authenticated
  using (user_id = (select auth.uid()));
create policy dashboard_preferences_update on public.dashboard_preferences for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- tablas de datos: acceso completo solo a las filas propias
create policy accounts_all on public.accounts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy categories_all on public.categories for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy transfers_all on public.transfers for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy transactions_all on public.transactions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Privilegios: nada para anon; authenticated solo lo necesario
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.user_preferences, public.dashboard_preferences,
              public.accounts, public.categories, public.transfers, public.transactions,
              public.account_balances
  from anon, public;

grant select, update on public.profiles, public.user_preferences, public.dashboard_preferences to authenticated;
grant select, insert, update, delete on public.accounts, public.categories,
                                         public.transfers, public.transactions to authenticated;
grant select on public.account_balances to authenticated;

revoke execute on function public.handle_new_user()            from public, anon, authenticated;
revoke execute on function public.seed_default_categories(uuid) from public, anon, authenticated;
revoke execute on function public.create_transfer(uuid, uuid, uuid, numeric, date, text, text) from public, anon;
grant  execute on function public.create_transfer(uuid, uuid, uuid, numeric, date, text, text) to authenticated;
