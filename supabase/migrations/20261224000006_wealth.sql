-- =============================================================================
-- NIVORA · Migración 0006 · Patrimonio avanzado (Fase 6): deudas e inversiones
--
-- Ejecutar DESPUÉS de 0002, 0003, 0004 y 0005. Aditiva: no borra datos.
-- Sustituye (create or replace / drop+create) tres funciones/vistas anteriores para que
-- incluyan lo nuevo: account_balances, net_worth_history y balance_forecast.
--
--   1. DEUDAS. Cada deuda es una CUENTA OCULTA (accounts.is_debt) con saldo negativo = capital
--      pendiente. Así las deudas restan del patrimonio (regla 2), concilian con los movimientos
--      (regla 6/15) y el pago de capital es un TRASPASO (no un gasto, regla 1). Los intereses
--      sí son un gasto real de la cuenta de pago (regla 5).
--   2. INVERSIONES (acciones, cripto, fondos): instruments, investment_trades (compra/venta con
--      comisión), investment_prices (histórico de cotizaciones/valoraciones, regla 8) y fx_rates.
--      Una compra es efectivo → activo, NO un gasto (reglas 12 y 13): si la operación indica la
--      cuenta, el efectivo de esa cuenta baja y el patrimonio solo baja por la comisión.
--   3. Valoración al último precio disponible (regla 4) en EUR, y patrimonio histórico con inversiones.
--
-- Principios: SECURITY INVOKER (RLS sigue aplicando), nada usa la service_role, importes en numeric.
-- La app NO ejecuta operaciones reales: es solo un registro (tracker).
-- =============================================================================

create type public.debt_kind as enum ('personal_loan', 'mortgage', 'private', 'financing', 'card', 'other');
create type public.instrument_kind as enum ('stock', 'crypto', 'fund');
create type public.quote_provider as enum ('manual', 'twelvedata', 'coingecko');
create type public.trade_side as enum ('buy', 'sell');

alter table public.accounts add column is_debt boolean not null default false;

-- ---------------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------------
create or replace function public.add_period(p_d date, p_f public.recurrence_frequency)
returns date
language sql
immutable
set search_path = ''
as $$
  select case p_f
    when 'weekly'    then p_d + 7
    when 'biweekly'  then p_d + 14
    when 'monthly'   then (p_d + interval '1 month')::date
    when 'bimonthly' then (p_d + interval '2 months')::date
    when 'quarterly' then (p_d + interval '3 months')::date
    when 'semiannual' then (p_d + interval '6 months')::date
    when 'yearly'    then (p_d + interval '1 year')::date
    else p_d + 30
  end
$$;

-- Efecto en EUR de una operación sobre el efectivo de su cuenta (redondeado a céntimos, igual en la vista y en el histórico)
create or replace function public.trade_cash_eur(p_side public.trade_side, p_qty numeric, p_price numeric, p_fee numeric, p_fx numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select round(
    case when p_side = 'buy' then -(p_qty * p_price + p_fee) else (p_qty * p_price - p_fee) end * p_fx, 2)
$$;

-- ---------------------------------------------------------------------------
-- 1. Deudas
-- ---------------------------------------------------------------------------
create table public.debts (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id         uuid not null,                 -- cuenta oculta: saldo = −capital pendiente
  creditor           text not null check (char_length(btrim(creditor)) between 1 and 80),
  kind               public.debt_kind not null default 'personal_loan',
  initial_principal  numeric(14,2) not null check (initial_principal > 0 and initial_principal < 1000000000000),
  interest_rate      numeric(7,4) check (interest_rate is null or interest_rate between 0 and 100),  -- TIN anual en %
  payment_amount     numeric(14,2) check (payment_amount is null or (payment_amount > 0 and payment_amount < 1000000000000)),
  frequency          public.recurrence_frequency not null default 'monthly' check (frequency <> 'custom'),
  start_date         date not null,
  due_date           date,                          -- vencimiento final
  next_due_on        date,                          -- próxima cuota (avanza al registrar una cuota regular)
  payment_account_id uuid,
  notes              text check (notes is null or char_length(notes) <= 1000),
  is_archived        boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (user_id, id),
  unique (account_id),
  foreign key (user_id, account_id)         references public.accounts (user_id, id) on delete cascade,
  foreign key (user_id, payment_account_id) references public.accounts (user_id, id) on delete set null (payment_account_id),
  check (due_date is null or due_date >= start_date)
);
create index debts_user_idx on public.debts (user_id, is_archived);
create trigger debts_updated_at before update on public.debts
  for each row execute function public.set_updated_at();

create table public.debt_payments (
  id             uuid primary key,                  -- lo genera el cliente (idempotencia)
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  debt_id        uuid not null,
  paid_on        date not null,
  principal      numeric(14,2) not null default 0 check (principal >= 0 and principal < 1000000000000),
  interest       numeric(14,2) not null default 0 check (interest >= 0 and interest < 1000000000000),
  kind           text not null default 'regular' check (kind in ('regular', 'extra')),
  from_account_id uuid not null,
  transfer_id    uuid references public.transfers (id) on delete set null,
  interest_tx_id uuid references public.transactions (id) on delete set null,
  notes          text check (notes is null or char_length(notes) <= 1000),
  created_at     timestamptz not null default now(),
  foreign key (user_id, debt_id) references public.debts (user_id, id) on delete cascade,
  check (principal + interest > 0)
);
create index debt_payments_debt_idx on public.debt_payments (debt_id, paid_on desc);

-- Crear o actualizar una deuda (la cuenta oculta se crea con el capital pendiente de HOY como saldo inicial)
create or replace function public.save_debt(
  p_id                  uuid,
  p_creditor            text,
  p_kind                public.debt_kind,
  p_initial_principal   numeric,
  p_opening_outstanding numeric,
  p_opening_date        date,
  p_interest_rate       numeric,
  p_payment_amount      numeric,
  p_frequency           public.recurrence_frequency,
  p_start_date          date,
  p_due_date            date,
  p_next_due_on         date,
  p_payment_account_id  uuid,
  p_notes               text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_acc  uuid;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_payment_account_id is not null and exists (
       select 1 from public.accounts where id = p_payment_account_id and user_id = v_user and is_debt) then
    raise exception 'payment account cannot be a debt' using errcode = '23514';
  end if;

  select account_id into v_acc from public.debts where id = p_id and user_id = v_user for update;
  if found then
    -- edición: solo datos descriptivos; el capital pendiente solo cambia con pagos
    update public.debts
       set creditor = p_creditor, kind = p_kind, interest_rate = p_interest_rate, payment_amount = p_payment_amount,
           frequency = p_frequency, start_date = p_start_date, due_date = p_due_date, next_due_on = p_next_due_on,
           payment_account_id = p_payment_account_id, notes = p_notes
     where id = p_id and user_id = v_user;
    update public.accounts set name = left(btrim(p_creditor), 60) where id = v_acc and user_id = v_user;
    return p_id;
  end if;

  if p_opening_outstanding is null or p_opening_outstanding <= 0 then
    raise exception 'opening outstanding must be positive' using errcode = '23514';
  end if;
  if p_opening_outstanding > p_initial_principal then
    raise exception 'outstanding capital cannot exceed the initial principal' using errcode = '23514';
  end if;

  insert into public.accounts (user_id, name, type, icon, color, initial_balance, initial_balance_date, currency, is_debt, include_in_net_worth)
  values (v_user, left(btrim(p_creditor), 60), 'other', 'landmark', '#E76F6F', -p_opening_outstanding, p_opening_date, 'EUR', true, true)
  returning id into v_acc;

  insert into public.debts (id, user_id, account_id, creditor, kind, initial_principal, interest_rate, payment_amount,
                            frequency, start_date, due_date, next_due_on, payment_account_id, notes)
  values (p_id, v_user, v_acc, p_creditor, p_kind, p_initial_principal, p_interest_rate, p_payment_amount,
          p_frequency, p_start_date, p_due_date, p_next_due_on, p_payment_account_id, p_notes);
  return p_id;
end;
$$;

-- Registrar un pago: capital = traspaso (no es gasto); intereses = gasto de la cuenta de pago
create or replace function public.record_debt_payment(
  p_id                   uuid,
  p_debt_id              uuid,
  p_paid_on              date,
  p_principal            numeric,
  p_interest             numeric,
  p_kind                 text,
  p_from_account_id      uuid,
  p_interest_category_id uuid default null,
  p_notes                text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  d      public.debts%rowtype;
  v_open date;
  v_bal  numeric;
  v_tx   uuid;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_kind not in ('regular', 'extra') then raise exception 'invalid payment kind' using errcode = '22023'; end if;
  if coalesce(p_principal, 0) < 0 or coalesce(p_interest, 0) < 0 or coalesce(p_principal, 0) + coalesce(p_interest, 0) <= 0 then
    raise exception 'payment must be positive' using errcode = '23514';
  end if;

  select * into d from public.debts where id = p_debt_id and user_id = v_user for update;
  if not found then raise exception 'debt not found' using errcode = 'P0002'; end if;

  if exists (select 1 from public.debt_payments where id = p_id and user_id = v_user) then
    return p_id;                                   -- idempotente: reintento del mismo pago
  end if;

  if exists (select 1 from public.accounts where id = p_from_account_id and user_id = v_user and is_debt) then
    raise exception 'payment account cannot be a debt' using errcode = '23514';
  end if;

  select initial_balance_date into v_open from public.accounts where id = d.account_id;
  if p_paid_on < v_open then
    raise exception 'payment before the opening date of the debt' using errcode = '22023';
  end if;

  select balance into v_bal from public.account_balances where account_id = d.account_id;
  if coalesce(p_principal, 0) > -v_bal then
    raise exception 'principal exceeds the outstanding capital' using errcode = '23514';
  end if;

  insert into public.debt_payments (id, user_id, debt_id, paid_on, principal, interest, kind, from_account_id, notes)
  values (p_id, v_user, p_debt_id, p_paid_on, coalesce(p_principal, 0), coalesce(p_interest, 0), p_kind, p_from_account_id, p_notes);

  if coalesce(p_principal, 0) > 0 then
    perform public.create_transfer(p_id, p_from_account_id, d.account_id, p_principal, p_paid_on,
                                   'Capital · ' || d.creditor, p_notes);
    update public.debt_payments set transfer_id = p_id where id = p_id;
  end if;

  if coalesce(p_interest, 0) > 0 then
    insert into public.transactions (user_id, account_id, category_id, type, status, amount, description, occurred_on)
    values (v_user, p_from_account_id, p_interest_category_id, 'expense', 'posted', p_interest,
            'Intereses · ' || d.creditor, p_paid_on)
    returning id into v_tx;
    update public.debt_payments set interest_tx_id = v_tx where id = p_id;
  end if;

  if p_kind = 'regular' and d.next_due_on is not null then
    update public.debts set next_due_on = public.add_period(d.next_due_on, d.frequency) where id = d.id;
  end if;
  return p_id;
end;
$$;

create or replace function public.delete_debt_payment(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  p public.debt_payments%rowtype;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into p from public.debt_payments where id = p_id and user_id = v_user for update;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if p.interest_tx_id is not null then delete from public.transactions where id = p.interest_tx_id and user_id = v_user; end if;
  if p.transfer_id is not null then delete from public.transfers where id = p.transfer_id and user_id = v_user; end if;
  delete from public.debt_payments where id = p_id and user_id = v_user;
end;
$$;

-- Archivar solo si no queda capital pendiente (si no, el pasivo desaparecería del patrimonio)
create or replace function public.set_debt_archived(p_id uuid, p_archived boolean)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_acc  uuid;
  v_bal  numeric;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select account_id into v_acc from public.debts where id = p_id and user_id = v_user for update;
  if not found then raise exception 'debt not found' using errcode = 'P0002'; end if;
  select balance into v_bal from public.account_balances where account_id = v_acc;
  if p_archived and v_bal < 0 then
    raise exception 'debt still has outstanding capital' using errcode = '23514';
  end if;
  update public.debts set is_archived = p_archived where id = p_id and user_id = v_user;
  update public.accounts set is_archived = p_archived where id = v_acc and user_id = v_user;
end;
$$;

-- Borrar una deuda con TODO su historial (pagos, traspasos de capital e intereses)
create or replace function public.delete_debt(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_acc  uuid;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select account_id into v_acc from public.debts where id = p_id and user_id = v_user for update;
  if not found then raise exception 'debt not found' using errcode = 'P0002'; end if;
  delete from public.transactions where user_id = v_user and id in
    (select interest_tx_id from public.debt_payments where debt_id = p_id and interest_tx_id is not null);
  delete from public.transfers where user_id = v_user and id in
    (select transfer_id from public.debt_payments where debt_id = p_id and transfer_id is not null);
  delete from public.debts where id = p_id and user_id = v_user;
  delete from public.accounts where id = v_acc and user_id = v_user;   -- restrict: falla si quedara algún movimiento
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Inversiones
-- ---------------------------------------------------------------------------
create table public.instruments (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        public.instrument_kind not null,
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  symbol      text not null check (char_length(btrim(symbol)) between 1 and 24),
  isin        text check (isin is null or isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
  currency    char(3) not null default 'EUR' check (currency ~ '^[A-Z]{3}$'),
  provider    public.quote_provider not null default 'manual',
  external_id text check (external_id is null or char_length(external_id) between 1 and 80),
  is_archived boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, id),
  check ((provider = 'manual') = (external_id is null)),
  check (provider <> 'coingecko' or (kind = 'crypto' and currency = 'EUR')),
  check (provider <> 'twelvedata' or kind = 'stock')
);
create unique index instruments_symbol_uq on public.instruments (user_id, kind, upper(symbol));
create trigger instruments_updated_at before update on public.instruments
  for each row execute function public.set_updated_at();

create table public.investment_trades (
  id            uuid primary key,                   -- lo genera el cliente (idempotencia)
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  instrument_id uuid not null,
  side          public.trade_side not null,
  quantity      numeric(24,8) not null check (quantity > 0),
  unit_price    numeric(20,8) not null check (unit_price >= 0),     -- en la divisa del activo
  fee           numeric(14,2) not null default 0 check (fee >= 0),  -- comisión, en la divisa del activo
  fx_to_eur     numeric(18,8) not null default 1 check (fx_to_eur > 0),  -- EUR por 1 unidad de la divisa del activo, ese día
  traded_on     date not null,
  account_id    uuid,                                -- cuenta/plataforma cuyo efectivo se mueve (EUR); opcional
  notes         text check (notes is null or char_length(notes) <= 1000),
  created_at    timestamptz not null default now(),
  foreign key (user_id, instrument_id) references public.instruments (user_id, id) on delete cascade,
  foreign key (user_id, account_id)    references public.accounts (user_id, id)    on delete restrict
);
create index investment_trades_instrument_idx on public.investment_trades (instrument_id, traded_on);
create index investment_trades_account_idx on public.investment_trades (account_id) where account_id is not null;

create table public.investment_prices (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  instrument_id uuid not null,
  price         numeric(20,8) not null check (price > 0),   -- en la divisa del activo
  as_of         timestamptz not null,                        -- cuándo es el precio (no cuándo se guardó)
  source        text not null check (source in ('manual', 'twelvedata', 'coingecko', 'trade')),
  trade_id      uuid references public.investment_trades (id) on delete cascade,
  created_at    timestamptz not null default now(),
  foreign key (user_id, instrument_id) references public.instruments (user_id, id) on delete cascade,
  unique (user_id, instrument_id, source, as_of)
);
create index investment_prices_latest_idx on public.investment_prices (instrument_id, as_of desc);

create table public.fx_rates (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  currency  char(3) not null check (currency ~ '^[A-Z]{3}$' and currency <> 'EUR'),
  rate      numeric(18,8) not null check (rate > 0),         -- EUR por 1 unidad de `currency`
  as_of     timestamptz not null,
  source    text not null check (source in ('frankfurter', 'manual')),
  created_at timestamptz not null default now(),
  unique (user_id, currency, source, as_of)
);
create index fx_rates_latest_idx on public.fx_rates (user_id, currency, as_of desc);

-- Nunca se puede vender más de lo que se tiene (comprobado en orden cronológico, también con operaciones retroactivas)
create or replace function public.check_trade_order()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_inst uuid := coalesce(new.instrument_id, old.instrument_id);
  v_user uuid := coalesce(new.user_id, old.user_id);
  v_min  numeric;
begin
  -- al borrar el activo (cascada) ya no hay nada que comprobar
  if tg_op = 'DELETE' and not exists (select 1 from public.instruments where id = v_inst) then return null; end if;
  select min(run) into v_min from (
    select sum(case when side = 'buy' then quantity else -quantity end)
             over (order by traded_on, case when side = 'buy' then 0 else 1 end, created_at, id) as run
      from public.investment_trades
     where user_id = v_user and instrument_id = v_inst
  ) s;
  if v_min < 0 then
    raise exception 'sell exceeds the holdings at that date' using errcode = '23514';
  end if;
  return null;
end;
$$;
create trigger investment_trades_order after insert or update or delete on public.investment_trades
  for each row execute function public.check_trade_order();

-- Registrar una operación (+ su precio de operación como punto de la serie de precios)
create or replace function public.record_trade(
  p_id            uuid,
  p_instrument_id uuid,
  p_side          public.trade_side,
  p_quantity      numeric,
  p_unit_price    numeric,
  p_fee           numeric,
  p_fx_to_eur     numeric,
  p_traded_on     date,
  p_account_id    uuid default null,
  p_notes         text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  i      public.instruments%rowtype;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if exists (select 1 from public.investment_trades where id = p_id and user_id = v_user) then return p_id; end if;

  select * into i from public.instruments where id = p_instrument_id and user_id = v_user;
  if not found then raise exception 'instrument not found' using errcode = 'P0002'; end if;
  if i.currency = 'EUR' and coalesce(p_fx_to_eur, 1) <> 1 then
    raise exception 'EUR instruments use an exchange rate of 1' using errcode = '23514';
  end if;
  if p_account_id is not null and not exists (
       select 1 from public.accounts where id = p_account_id and user_id = v_user and currency = 'EUR' and not is_debt) then
    raise exception 'the linked account must be a regular EUR account' using errcode = '23514';
  end if;

  insert into public.investment_trades (id, user_id, instrument_id, side, quantity, unit_price, fee, fx_to_eur, traded_on, account_id, notes)
  values (p_id, v_user, p_instrument_id, p_side, p_quantity, p_unit_price, coalesce(p_fee, 0), coalesce(p_fx_to_eur, 1),
          p_traded_on, p_account_id, p_notes);

  if p_unit_price > 0 then
    insert into public.investment_prices (user_id, instrument_id, price, as_of, source, trade_id)
    values (v_user, p_instrument_id, p_unit_price, least((p_traded_on::timestamp + interval '12 hours') at time zone 'UTC', now()), 'trade', p_id)
    on conflict (user_id, instrument_id, source, as_of) do nothing;
  end if;
  return p_id;
end;
$$;

create or replace function public.delete_trade(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from public.investment_trades where id = p_id and user_id = v_user;   -- el precio de la operación se borra en cascada
  if not found then raise exception 'trade not found' using errcode = 'P0002'; end if;
end;
$$;

-- Valoración a fecha (null = ahora): cantidad × último precio disponible ≤ fecha × tipo de cambio a EUR.
-- Si no hay tipo de cambio guardado, se usa el de la última operación. No se inventa ningún precio:
-- el precio es siempre una fila de investment_prices (cotización, valoración manual o precio de operación).
create or replace function public.instrument_valuation(p_upto date default null)
returns table (
  instrument_id uuid,
  quantity      numeric,
  price         numeric,
  price_as_of   timestamptz,
  price_source  text,
  currency      char(3),
  fx            numeric,
  value_eur     numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  with held as (
    select i.id, i.currency, i.user_id,
           sum(case when t.side = 'buy' then t.quantity else -t.quantity end) as qty
      from public.instruments i
      join public.investment_trades t on t.instrument_id = i.id and t.user_id = i.user_id
     where i.user_id = (select auth.uid()) and (p_upto is null or t.traded_on <= p_upto)
     group by i.id, i.currency, i.user_id
    having sum(case when t.side = 'buy' then t.quantity else -t.quantity end) > 0
  )
  select h.id, h.qty, pr.price, pr.as_of, pr.source, h.currency, fx.rate,
         case when pr.price is null or fx.rate is null then null else round(h.qty * pr.price * fx.rate, 2) end
    from held h
    left join lateral (
      select p.price, p.as_of, p.source
        from public.investment_prices p
       where p.instrument_id = h.id and p.user_id = h.user_id
         and (p_upto is null or (p.as_of at time zone 'UTC')::date <= p_upto)
       order by p.as_of desc, p.created_at desc
       limit 1
    ) pr on true
    left join lateral (
      select case when h.currency = 'EUR' then 1::numeric else coalesce(
               (select r.rate from public.fx_rates r
                 where r.user_id = h.user_id and r.currency = h.currency
                   and (p_upto is null or (r.as_of at time zone 'UTC')::date <= p_upto)
                 order by r.as_of desc, r.created_at desc limit 1),
               (select t.fx_to_eur from public.investment_trades t
                 where t.instrument_id = h.id and t.user_id = h.user_id and (p_upto is null or t.traded_on <= p_upto)
                 order by t.traded_on desc, t.created_at desc limit 1)
             ) end as rate
    ) fx on true
$$;

-- ---------------------------------------------------------------------------
-- 3. Vistas/funciones anteriores, ahora con operaciones y deudas
-- ---------------------------------------------------------------------------
-- Saldo = saldo inicial + movimientos realizados + efectivo de operaciones de inversión vinculadas a la cuenta
create or replace view public.account_balances with (security_invoker = true) as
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
      ), 0)
    + case when a.currency = 'EUR' then coalesce((
        select sum(public.trade_cash_eur(x.side, x.quantity, x.unit_price, x.fee, x.fx_to_eur))
          from public.investment_trades x
         where x.account_id = a.id and x.user_id = a.user_id and x.traded_on >= a.initial_balance_date
      ), 0) else 0 end
    as balance
from public.accounts a
left join public.transactions t
  on  t.account_id = a.id
  and t.user_id    = a.user_id
  and t.status     = 'posted'
  and t.occurred_on >= a.initial_balance_date
group by a.id, a.user_id, a.currency, a.initial_balance, a.initial_balance_date;

-- Patrimonio mensual: cuentas (las deudas son cuentas con saldo negativo → pasivos) + inversiones valoradas a esa fecha
drop function public.net_worth_history(date, integer);
create function public.net_worth_history(p_today date, p_months integer default 12)
returns table (
  month_start date,
  is_current  boolean,
  accounts    integer,
  assets      numeric,
  liabilities numeric,
  investments numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  with months as (
    select (date_trunc('month', p_today) - make_interval(months => n))::date as m, n
      from generate_series(0, greatest(1, least(coalesce(p_months, 12), 36)) - 1) as n
  ),
  points as (
    select m, (n = 0) as is_current,
           case when n = 0 then null else (m + interval '1 month' - interval '1 day')::date end as upto
      from months
  ),
  per_account as (
    select p.m, p.is_current, a.id,
           a.initial_balance + coalesce((
             select sum(case when t.type = 'income' then t.amount
                             when t.type = 'expense' then -t.amount
                             when t.transfer_direction = 'in' then t.amount
                             else -t.amount end)
               from public.transactions t
              where t.account_id = a.id
                and t.status = 'posted'
                and t.occurred_on >= a.initial_balance_date
                and (p.upto is null or t.occurred_on <= p.upto)
           ), 0)
           + coalesce((
             select sum(public.trade_cash_eur(x.side, x.quantity, x.unit_price, x.fee, x.fx_to_eur))
               from public.investment_trades x
              where x.account_id = a.id
                and x.traded_on >= a.initial_balance_date
                and (p.upto is null or x.traded_on <= p.upto)
           ), 0) as balance
      from points p
      join public.accounts a
        on not a.is_archived
       and a.include_in_net_worth
       and a.currency = 'EUR'
       and (p.upto is null or a.initial_balance_date <= p.upto)
  ),
  inv as (
    select p.m, coalesce((select sum(v.value_eur) from public.instrument_valuation(p.upto) v), 0) as value
      from points p
  )
  select p.m,
         p.is_current,
         count(pa.id)::integer,
         coalesce(sum(greatest(pa.balance, 0)), 0) + max(inv.value),
         coalesce(sum(greatest(-pa.balance, 0)), 0),
         max(inv.value)
    from points p
    left join per_account pa on pa.m = p.m
    join inv on inv.m = p.m
   group by p.m, p.is_current
   order by p.m
$$;

-- Previsión de saldo: solo cuentas «de efectivo» (sin las ocultas de deuda)
create or replace function public.balance_forecast(p_today date)
returns table (horizon integer, projected numeric, planned_income numeric, planned_expense numeric, planned_count integer)
language sql
stable
security invoker
set search_path = ''
as $$
  with accs as (
    select a.id, b.balance
      from public.accounts a
      join public.account_balances b on b.account_id = a.id
     where a.user_id = (select auth.uid()) and not a.is_archived and a.include_in_net_worth and a.currency = 'EUR'
       and not a.is_debt
  ), base as (
    select coalesce(sum(balance), 0) as bal from accs
  ), h as (
    select unnest(array[0, 7, 30, 90]) as d
  ), items as (
    select s.scheduled_on, s.type, s.amount,
           (fa.id is not null) as from_in, (ta.id is not null) as to_in
      from public.scheduled_transactions s
      left join accs fa on fa.id = s.account_id
      left join accs ta on ta.id = s.to_account_id
     where s.user_id = (select auth.uid()) and s.status = 'planned'
  )
  select h.d,
         base.bal + coalesce(sum(case i.type
           when 'income'   then case when i.from_in then i.amount else 0 end
           when 'expense'  then case when i.from_in then -i.amount else 0 end
           when 'transfer' then (case when i.from_in then -i.amount else 0 end) + (case when i.to_in then i.amount else 0 end)
         end), 0),
         coalesce(sum(case when i.type = 'income'  and i.from_in then i.amount end), 0),
         coalesce(sum(case when i.type = 'expense' and i.from_in then i.amount end), 0),
         count(case when i.from_in or i.to_in then 1 end)::integer
    from h
   cross join base
    left join items i on i.scheduled_on <= p_today + h.d
   group by h.d, base.bal
   order by h.d
$$;

-- ---------------------------------------------------------------------------
-- 4. RLS y permisos
-- ---------------------------------------------------------------------------
alter table public.debts              enable row level security;
alter table public.debt_payments      enable row level security;
alter table public.instruments        enable row level security;
alter table public.investment_trades  enable row level security;
alter table public.investment_prices  enable row level security;
alter table public.fx_rates           enable row level security;

create policy debts_all             on public.debts             for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy debt_payments_all     on public.debt_payments     for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy instruments_all       on public.instruments       for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy investment_trades_all on public.investment_trades for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy investment_prices_all on public.investment_prices for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy fx_rates_all          on public.fx_rates          for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.debts, public.debt_payments, public.instruments, public.investment_trades,
              public.investment_prices, public.fx_rates from anon, public;
grant select, insert, update, delete on public.debts, public.debt_payments, public.instruments,
              public.investment_trades, public.investment_prices, public.fx_rates to authenticated;

revoke execute on function
  public.add_period(date, public.recurrence_frequency),
  public.trade_cash_eur(public.trade_side, numeric, numeric, numeric, numeric),
  public.save_debt(uuid, text, public.debt_kind, numeric, numeric, date, numeric, numeric, public.recurrence_frequency, date, date, date, uuid, text),
  public.record_debt_payment(uuid, uuid, date, numeric, numeric, text, uuid, uuid, text),
  public.delete_debt_payment(uuid),
  public.set_debt_archived(uuid, boolean),
  public.delete_debt(uuid),
  public.check_trade_order(),
  public.record_trade(uuid, uuid, public.trade_side, numeric, numeric, numeric, numeric, date, uuid, text),
  public.delete_trade(uuid),
  public.instrument_valuation(date),
  public.net_worth_history(date, integer),
  public.balance_forecast(date)
  from public, anon;

grant execute on function
  public.add_period(date, public.recurrence_frequency),
  public.trade_cash_eur(public.trade_side, numeric, numeric, numeric, numeric),
  public.save_debt(uuid, text, public.debt_kind, numeric, numeric, date, numeric, numeric, public.recurrence_frequency, date, date, date, uuid, text),
  public.record_debt_payment(uuid, uuid, date, numeric, numeric, text, uuid, uuid, text),
  public.delete_debt_payment(uuid),
  public.set_debt_archived(uuid, boolean),
  public.delete_debt(uuid),
  public.record_trade(uuid, uuid, public.trade_side, numeric, numeric, numeric, numeric, date, uuid, text),
  public.delete_trade(uuid),
  public.instrument_valuation(date),
  public.net_worth_history(date, integer),
  public.balance_forecast(date)
  to authenticated;
