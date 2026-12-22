-- =============================================================================
-- NIVORA · Migración 0005 · Planificación (Fase 5)
--
-- ADITIVA: no modifica ni borra datos existentes. Ejecutar DESPUÉS de 0002, 0003 y 0004.
--
--   1. recurring_rules        — reglas de recurrencia (la «serie»)
--   2. scheduled_transactions — ocurrencias PREVISTAS (planned) → realizadas (done) / omitidas (skipped)
--   3. Generación idempotente de ocurrencias (en la BD, apta para pg_cron)
--   4. complete / skip / reopen de una ocurrencia (atómicas)
--   5. balance_forecast()     — saldo previsto a 7 / 30 / 90 días
--   6. budgets + budget_status()
--   7. savings_goals + goal_contributions + savings_goal_progress
--
-- Principios:
--   · Previsto ≠ real: una ocurrencia prevista NO es un movimiento. Solo al marcarla
--     como realizada se crea el movimiento real (en la misma transacción).
--   · Una ocurrencia solo puede generarse una vez: UNIQUE (rule_id, original_on).
--   · Una ocurrencia solo puede dar lugar a UN movimiento real (bloqueo de fila + estado).
--   · Un objetivo de ahorro es seguimiento, NO crea dinero ni activos (no toca transactions).
--   · SECURITY INVOKER en todo: RLS sigue aplicando; nada usa la service_role.
-- =============================================================================

create type public.recurrence_frequency as enum
  ('weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly', 'custom');
create type public.schedule_status as enum ('planned', 'done', 'skipped');

-- ---------------------------------------------------------------------------
-- 1. Reglas de recurrencia
-- ---------------------------------------------------------------------------
create table public.recurring_rules (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id           uuid not null,
  to_account_id        uuid,                       -- solo traspasos
  category_id          uuid,
  type                 public.transaction_type not null,
  amount               numeric(14,2) not null check (amount > 0 and amount < 1000000000000),
  description          text not null default '' check (char_length(description) <= 200),
  notes                text check (notes is null or char_length(notes) <= 1000),
  frequency            public.recurrence_frequency not null,
  custom_days          integer check (custom_days between 1 and 3660),
  start_date           date not null,
  end_date             date,
  is_active            boolean not null default true,
  -- las ocurrencias hasta esta fecha (incluida) ya se han generado
  materialized_through date not null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, account_id)    references public.accounts (user_id, id)   on delete restrict,
  foreign key (user_id, to_account_id) references public.accounts (user_id, id)   on delete restrict,
  foreign key (user_id, category_id)   references public.categories (user_id, id) on delete set null (category_id),
  check ((frequency = 'custom') = (custom_days is not null)),
  check (end_date is null or end_date >= start_date),
  check (
    (type = 'transfer' and to_account_id is not null and to_account_id <> account_id and category_id is null)
    or (type <> 'transfer' and to_account_id is null)
  )
);
create index recurring_rules_user_idx on public.recurring_rules (user_id, is_active);
create trigger recurring_rules_updated_at before update on public.recurring_rules
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Ocurrencias previstas (y eventos puntuales: rule_id NULL)
-- ---------------------------------------------------------------------------
create table public.scheduled_transactions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  rule_id        uuid,
  account_id     uuid not null,
  to_account_id  uuid,
  category_id    uuid,
  type           public.transaction_type not null,
  amount         numeric(14,2) not null check (amount > 0 and amount < 1000000000000),
  description    text not null default '' check (char_length(description) <= 200),
  notes          text check (notes is null or char_length(notes) <= 1000),
  scheduled_on   date not null,
  original_on    date not null,                 -- fecha que le correspondía en la serie (no cambia si se mueve)
  status         public.schedule_status not null default 'planned',
  is_override    boolean not null default false, -- editada a mano: los cambios de la serie no la pisan
  completed_on   date,
  transaction_id uuid,                          -- movimiento real (ingreso/gasto)
  transfer_id    uuid,                          -- traspaso real
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, rule_id)        references public.recurring_rules (user_id, id) on delete set null (rule_id),
  foreign key (user_id, account_id)     references public.accounts (user_id, id)        on delete restrict,
  foreign key (user_id, to_account_id)  references public.accounts (user_id, id)        on delete restrict,
  foreign key (user_id, category_id)    references public.categories (user_id, id)      on delete set null (category_id),
  foreign key (user_id, transaction_id) references public.transactions (user_id, id)    on delete set null (transaction_id),
  foreign key (user_id, transfer_id)    references public.transfers (user_id, id)       on delete set null (transfer_id),
  check ((status = 'done') = (completed_on is not null)),
  check (
    (type = 'transfer' and to_account_id is not null and to_account_id <> account_id and category_id is null)
    or (type <> 'transfer' and to_account_id is null)
  )
);
-- Una ocurrencia de una serie solo puede existir una vez → nunca dos movimientos por la misma
create unique index scheduled_rule_occurrence_uq
  on public.scheduled_transactions (rule_id, original_on) where rule_id is not null;
create index scheduled_user_date_idx   on public.scheduled_transactions (user_id, scheduled_on);
create index scheduled_planned_idx     on public.scheduled_transactions (user_id, scheduled_on) where status = 'planned';
create trigger scheduled_updated_at before update on public.scheduled_transactions
  for each row execute function public.set_updated_at();

-- Coherencia categoría ↔ tipo (reglas y ocurrencias)
create or replace function public.check_schedule_category_kind()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_kind public.category_kind;
begin
  if new.category_id is not null then
    select c.kind into v_kind from public.categories c where c.id = new.category_id and c.user_id = new.user_id;
    if found and v_kind::text is distinct from new.type::text then
      raise exception 'category kind must match type' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger recurring_rules_category_kind before insert or update on public.recurring_rules
  for each row execute function public.check_schedule_category_kind();
create trigger scheduled_category_kind before insert or update on public.scheduled_transactions
  for each row execute function public.check_schedule_category_kind();

-- Editar una sola ocurrencia (aún prevista) de una serie la marca como «override»
create or replace function public.scheduled_mark_override()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.rule_id is not null and old.status = 'planned' and new.status = 'planned' and (
       new.amount is distinct from old.amount or new.description is distinct from old.description
    or new.scheduled_on is distinct from old.scheduled_on or new.category_id is distinct from old.category_id
    or new.account_id is distinct from old.account_id or new.to_account_id is distinct from old.to_account_id
    or new.notes is distinct from old.notes) then
    new.is_override := true;
  end if;
  return new;
end;
$$;
create trigger scheduled_mark_override before update on public.scheduled_transactions
  for each row execute function public.scheduled_mark_override();

-- ---------------------------------------------------------------------------
-- 3. Generación de ocurrencias
--    La k-ésima ocurrencia se calcula SIEMPRE desde la fecha de inicio (no encadenando),
--    así «31 de cada mes» cae en 28/29/30 en los meses cortos y vuelve al 31 después.
-- ---------------------------------------------------------------------------
create or replace function public.occurrence_date(
  p_start date, p_freq public.recurrence_frequency, p_custom integer, p_k integer
)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_months integer;
  v_first  date;
  v_last   integer;
  v_day    integer;
begin
  if p_freq = 'weekly'   then return p_start + 7 * p_k;  end if;
  if p_freq = 'biweekly' then return p_start + 14 * p_k; end if;
  if p_freq = 'custom'   then return p_start + p_custom * p_k; end if;
  v_months := case p_freq when 'monthly' then 1 when 'bimonthly' then 2 when 'quarterly' then 3 when 'semiannual' then 6 else 12 end;
  v_first := (date_trunc('month', p_start)::date + (v_months * p_k) * interval '1 month')::date;
  v_last  := extract(day from (v_first + interval '1 month' - interval '1 day'))::integer;
  v_day   := least(extract(day from p_start)::integer, v_last);
  return v_first + (v_day - 1);
end;
$$;

-- Genera (idempotente) las ocurrencias pendientes de UNA regla hasta p_until. Devuelve cuántas creó.
create or replace function public._materialize_rule(p_rule_id uuid, p_until date)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r        public.recurring_rules%rowtype;
  v_from   date;
  v_to     date;
  v_d      date;
  v_k      integer := 0;
  v_n      integer := 0;
  v_rows   integer;
begin
  select * into r from public.recurring_rules where id = p_rule_id;
  if not found or not r.is_active then return 0; end if;

  v_from := r.materialized_through + 1;
  v_to   := least(p_until, coalesce(r.end_date, p_until));
  if v_from > v_to then return 0; end if;

  loop
    v_d := public.occurrence_date(r.start_date, r.frequency, r.custom_days, v_k);
    exit when v_d > v_to or v_k > 20000;
    if v_d >= v_from then
      insert into public.scheduled_transactions
        (user_id, rule_id, account_id, to_account_id, category_id, type, amount, description, notes, scheduled_on, original_on)
      values
        (r.user_id, r.id, r.account_id, r.to_account_id, r.category_id, r.type, r.amount, r.description, r.notes, v_d, v_d)
      on conflict (rule_id, original_on) where rule_id is not null do nothing;
      get diagnostics v_rows = row_count;
      v_n := v_n + v_rows;
    end if;
    v_k := v_k + 1;
  end loop;

  update public.recurring_rules set materialized_through = v_to where id = r.id;
  return v_n;
end;
$$;

-- Para la persona autenticada (se llama al abrir la app y al guardar una regla)
create or replace function public.materialize_recurring(p_today date, p_horizon integer default 366)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_id   uuid;
  v_n    integer := 0;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  for v_id in select id from public.recurring_rules where user_id = v_user and is_active loop
    v_n := v_n + public._materialize_rule(v_id, p_today + least(greatest(p_horizon, 1), 730));
  end loop;
  return v_n;
end;
$$;

-- Para un trabajo programado (pg_cron, ver SETUP.md): todas las reglas de todos los usuarios.
-- NO es ejecutable por usuarios de la app; solo por el rol que programa el trabajo.
create or replace function public.materialize_recurring_all(p_today date default current_date, p_horizon integer default 366)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_n  integer := 0;
begin
  for v_id in select id from public.recurring_rules where is_active loop
    v_n := v_n + public._materialize_rule(v_id, p_today + least(greatest(p_horizon, 1), 730));
  end loop;
  return v_n;
end;
$$;

-- Crear o editar la serie completa (atómico, idempotente por id).
-- Al editar: se regeneran las ocurrencias futuras PREVISTAS que no se hubieran editado a mano.
-- Lo ya realizado, omitido o pasado no se toca.
create or replace function public.save_recurring_rule(
  p_id uuid, p_account_id uuid, p_to_account_id uuid, p_category_id uuid, p_type public.transaction_type,
  p_amount numeric, p_description text, p_notes text, p_frequency public.recurrence_frequency,
  p_custom_days integer, p_start_date date, p_end_date date, p_is_active boolean, p_today date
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

  if exists (select 1 from public.recurring_rules where id = p_id and user_id = v_user) then
    update public.recurring_rules set
      account_id = p_account_id, to_account_id = p_to_account_id, category_id = p_category_id, type = p_type,
      amount = p_amount, description = coalesce(p_description, ''), notes = p_notes, frequency = p_frequency,
      custom_days = p_custom_days, start_date = p_start_date, end_date = p_end_date, is_active = p_is_active,
      materialized_through = greatest(p_start_date - 1, p_today - 1)
    where id = p_id and user_id = v_user;

    delete from public.scheduled_transactions
     where rule_id = p_id and user_id = v_user and status = 'planned' and not is_override and original_on >= p_today;
  else
    insert into public.recurring_rules
      (id, user_id, account_id, to_account_id, category_id, type, amount, description, notes, frequency,
       custom_days, start_date, end_date, is_active, materialized_through)
    values
      (p_id, v_user, p_account_id, p_to_account_id, p_category_id, p_type, p_amount, coalesce(p_description, ''), p_notes,
       p_frequency, p_custom_days, p_start_date, p_end_date, p_is_active, greatest(p_start_date - 1, p_today - 1));
  end if;

  if p_is_active then
    perform public._materialize_rule(p_id, p_today + 366);
  end if;
  return p_id;
end;
$$;

-- Borra la serie y sus ocurrencias PREVISTAS; el historial (realizadas/omitidas) se conserva sin regla.
create or replace function public.delete_recurring_rule(p_id uuid)
returns void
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
  perform 1 from public.recurring_rules where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'rule not found' using errcode = 'P0002';
  end if;
  delete from public.scheduled_transactions where rule_id = p_id and user_id = v_user and status = 'planned';
  delete from public.recurring_rules where id = p_id and user_id = v_user;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Realizar / omitir / reabrir una ocurrencia
-- ---------------------------------------------------------------------------
create or replace function public.complete_scheduled(
  p_id uuid, p_occurred_on date default null, p_amount numeric default null, p_description text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  s        public.scheduled_transactions%rowtype;
  v_amount numeric;
  v_date   date;
  v_desc   text;
  v_tx     uuid;
  v_tr     uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select * into s from public.scheduled_transactions where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'scheduled item not found' using errcode = 'P0002';
  end if;
  if s.status = 'done' then   -- idempotente: no crea un segundo movimiento
    return jsonb_build_object('transaction_id', s.transaction_id, 'transfer_id', s.transfer_id, 'already_done', true);
  end if;
  if s.status = 'skipped' then
    raise exception 'scheduled item is skipped' using errcode = '22023';
  end if;

  v_amount := coalesce(p_amount, s.amount);
  v_date   := coalesce(p_occurred_on, s.scheduled_on);
  v_desc   := coalesce(p_description, s.description);

  if s.type = 'transfer' then
    v_tr := gen_random_uuid();
    perform public.create_transfer(v_tr, s.account_id, s.to_account_id, v_amount, v_date, v_desc, s.notes);
  else
    insert into public.transactions (user_id, account_id, category_id, type, status, amount, description, notes, occurred_on)
    values (v_user, s.account_id, s.category_id, s.type, 'posted', v_amount, v_desc, s.notes, v_date)
    returning id into v_tx;
  end if;

  update public.scheduled_transactions
     set status = 'done', completed_on = v_date, transaction_id = v_tx, transfer_id = v_tr
   where id = p_id and user_id = v_user;

  return jsonb_build_object('transaction_id', v_tx, 'transfer_id', v_tr, 'already_done', false);
end;
$$;

create or replace function public.skip_scheduled(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_status public.schedule_status;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select status into v_status from public.scheduled_transactions where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'scheduled item not found' using errcode = 'P0002';
  end if;
  if v_status = 'done' then
    raise exception 'scheduled item already completed' using errcode = '22023';
  end if;
  update public.scheduled_transactions set status = 'skipped' where id = p_id and user_id = v_user;
end;
$$;

-- Deshace «realizado» (borra el movimiento real) u «omitido». Vuelve a estar prevista.
create or replace function public.reopen_scheduled(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  s      public.scheduled_transactions%rowtype;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select * into s from public.scheduled_transactions where id = p_id and user_id = v_user for update;
  if not found then
    raise exception 'scheduled item not found' using errcode = 'P0002';
  end if;
  if s.status = 'planned' then return; end if;

  if s.transaction_id is not null then
    delete from public.transactions where id = s.transaction_id and user_id = v_user;
  end if;
  if s.transfer_id is not null then
    delete from public.transfers where id = s.transfer_id and user_id = v_user;   -- las dos patas caen en cascada
  end if;
  update public.scheduled_transactions
     set status = 'planned', completed_on = null, transaction_id = null, transfer_id = null
   where id = p_id and user_id = v_user;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Previsión de saldo
--    Saldo actual de las cuentas activas en EUR que cuentan en el patrimonio
--    + ocurrencias PREVISTAS hasta cada horizonte. Incluye las vencidas sin confirmar
--    (se esperaba que ya hubieran ocurrido). Los traspasos entre cuentas del conjunto suman 0.
--    horizon 0 = hoy (saldo actual + vencidas).
-- ---------------------------------------------------------------------------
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
-- 6. Presupuestos mensuales por categoría o subcategoría
-- ---------------------------------------------------------------------------
create or replace function public.thresholds_valid(p_t integer[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_t is not null
     and cardinality(p_t) between 1 and 5
     and not exists (select 1 from unnest(p_t) x where x is null or x not between 1 and 500)
$$;

create table public.budgets (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category_id      uuid not null,
  amount           numeric(14,2) not null check (amount > 0 and amount < 1000000000000),
  alert_thresholds integer[] not null default '{50,80,100}' check (public.thresholds_valid(alert_thresholds)),
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, category_id),
  foreign key (user_id, category_id) references public.categories (user_id, id) on delete cascade
);
create trigger budgets_updated_at before update on public.budgets
  for each row execute function public.set_updated_at();

create or replace function public.budgets_check_category()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_kind public.category_kind;
begin
  select c.kind into v_kind from public.categories c where c.id = new.category_id and c.user_id = new.user_id;
  if v_kind is distinct from 'expense' then
    raise exception 'budgets only apply to expense categories' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger budgets_check_category before insert or update on public.budgets
  for each row execute function public.budgets_check_category();

-- Gastado en el mes: solo gastos REALIZADOS. Un presupuesto de categoría principal incluye sus
-- subcategorías; uno de subcategoría, solo la suya. Los traspasos nunca cuentan.
create or replace function public.budget_status(p_month date)
returns table (budget_id uuid, category_id uuid, amount numeric, spent numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select b.id, b.category_id, b.amount,
         coalesce((
           select sum(t.amount)
             from public.transactions t
            where t.user_id = b.user_id and t.type = 'expense' and t.status = 'posted'
              and t.occurred_on >= date_trunc('month', p_month)::date
              and t.occurred_on <  (date_trunc('month', p_month) + interval '1 month')::date
              and (t.category_id = b.category_id
                   or t.category_id in (select c.id from public.categories c where c.parent_id = b.category_id and c.user_id = b.user_id))
         ), 0)
    from public.budgets b
   where b.user_id = (select auth.uid()) and b.is_active
$$;

-- ---------------------------------------------------------------------------
-- 7. Objetivos de ahorro (seguimiento; NO crean dinero ni movimientos)
-- ---------------------------------------------------------------------------
create table public.savings_goals (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name           text not null check (char_length(btrim(name)) between 1 and 60),
  target_amount  numeric(14,2) not null check (target_amount > 0 and target_amount < 1000000000000),
  deadline       date,
  account_id     uuid,                      -- informativo: dónde está guardado el dinero
  icon           text not null default 'piggy-bank' check (char_length(icon) <= 32),
  color          text not null default '#238B70' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  is_archived    boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, account_id) references public.accounts (user_id, id) on delete set null (account_id)
);
create index savings_goals_user_idx on public.savings_goals (user_id, is_archived);
create trigger savings_goals_updated_at before update on public.savings_goals
  for each row execute function public.set_updated_at();

create table public.goal_contributions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  goal_id      uuid not null,
  amount       numeric(14,2) not null check (amount <> 0 and abs(amount) < 1000000000000),  -- negativo = retirada
  occurred_on  date not null,
  note         text check (note is null or char_length(note) <= 200),
  created_at   timestamptz not null default now(),
  foreign key (user_id, goal_id) references public.savings_goals (user_id, id) on delete cascade
);
create index goal_contributions_goal_idx on public.goal_contributions (goal_id, occurred_on desc);

create view public.savings_goal_progress with (security_invoker = true) as
select g.*, coalesce(sum(c.amount), 0) as saved
  from public.savings_goals g
  left join public.goal_contributions c on c.goal_id = g.id and c.user_id = g.user_id
 group by g.id;

-- ---------------------------------------------------------------------------
-- RLS y privilegios
-- ---------------------------------------------------------------------------
alter table public.recurring_rules        enable row level security;
alter table public.scheduled_transactions enable row level security;
alter table public.budgets                enable row level security;
alter table public.savings_goals          enable row level security;
alter table public.goal_contributions     enable row level security;

create policy recurring_rules_all        on public.recurring_rules        for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy scheduled_transactions_all on public.scheduled_transactions for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy budgets_all                on public.budgets                for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy savings_goals_all          on public.savings_goals          for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy goal_contributions_all     on public.goal_contributions     for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.recurring_rules, public.scheduled_transactions, public.budgets,
              public.savings_goals, public.goal_contributions, public.savings_goal_progress
  from anon, public;
grant select, insert, update, delete on public.recurring_rules, public.scheduled_transactions, public.budgets,
                                         public.savings_goals, public.goal_contributions to authenticated;
grant select on public.savings_goal_progress to authenticated;

revoke execute on function
  public.occurrence_date(date, public.recurrence_frequency, integer, integer),
  public._materialize_rule(uuid, date),
  public.materialize_recurring(date, integer),
  public.materialize_recurring_all(date, integer),
  public.save_recurring_rule(uuid, uuid, uuid, uuid, public.transaction_type, numeric, text, text, public.recurrence_frequency, integer, date, date, boolean, date),
  public.delete_recurring_rule(uuid),
  public.complete_scheduled(uuid, date, numeric, text),
  public.skip_scheduled(uuid),
  public.reopen_scheduled(uuid),
  public.balance_forecast(date),
  public.budget_status(date),
  public.thresholds_valid(integer[]),
  public.check_schedule_category_kind(),
  public.scheduled_mark_override(),
  public.budgets_check_category()
  from public, anon;

grant execute on function
  public.occurrence_date(date, public.recurrence_frequency, integer, integer),
  public._materialize_rule(uuid, date),
  public.materialize_recurring(date, integer),
  public.save_recurring_rule(uuid, uuid, uuid, uuid, public.transaction_type, numeric, text, text, public.recurrence_frequency, integer, date, date, boolean, date),
  public.delete_recurring_rule(uuid),
  public.complete_scheduled(uuid, date, numeric, text),
  public.skip_scheduled(uuid),
  public.reopen_scheduled(uuid),
  public.balance_forecast(date),
  public.budget_status(date),
  public.thresholds_valid(integer[])
  to authenticated;
-- materialize_recurring_all: solo para el rol que programa el trabajo (pg_cron), nunca para usuarios de la app.
revoke execute on function public.materialize_recurring_all(date, integer) from authenticated;
