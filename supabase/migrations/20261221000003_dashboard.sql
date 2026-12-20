-- =============================================================================
-- NIVORA · Migración 0003 · Dashboard (Fase 3)
-- ADITIVA. No modifica datos.
--
--  1. net_worth_history(): patrimonio (activos/pasivos) al final de cada mes,
--     CALCULADO desde los movimientos (no hay instantáneas que puedan desfasarse).
--  2. monthly_summary(): ingresos y gastos realizados por mes.
--  3. Validación de dashboard_preferences.layout (forma y tamaño).
--
-- Criterios (los mismos que la vista account_balances):
--   · saldo = saldo inicial + movimientos REALIZADOS con fecha >= fecha del saldo inicial
--   · una cuenta no cuenta en un mes anterior a su fecha de saldo inicial
--   · patrimonio: cuentas no archivadas, incluidas en el patrimonio y en EUR
--     (multidivisa llega en la Fase 6). Saldo positivo = activo, negativo = pasivo.
--   · el último punto es "ahora" (sin tope de fecha) → coincide exactamente con account_balances
-- =============================================================================

create or replace function public.net_worth_history(p_today date, p_months integer default 12)
returns table (
  month_start date,
  is_current  boolean,
  accounts    integer,
  assets      numeric,
  liabilities numeric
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
    -- n = 0 → ahora (sin tope); resto → último día de ese mes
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
           ), 0) as balance
      from points p
      join public.accounts a
        on not a.is_archived
       and a.include_in_net_worth
       and a.currency = 'EUR'
       and (p.upto is null or a.initial_balance_date <= p.upto)
  )
  select p.m,
         p.is_current,
         count(pa.id)::integer,
         coalesce(sum(greatest(pa.balance, 0)), 0),
         coalesce(sum(greatest(-pa.balance, 0)), 0)
    from points p
    left join per_account pa on pa.m = p.m
   group by p.m, p.is_current
   order by p.m
$$;

create or replace function public.monthly_summary(p_today date, p_months integer default 6)
returns table (
  month_start date,
  income      numeric,
  expense     numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  with months as (
    select (date_trunc('month', p_today) - make_interval(months => n))::date as m
      from generate_series(0, greatest(1, least(coalesce(p_months, 6), 36)) - 1) as n
  )
  select mo.m,
         coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
         coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
    from months mo
    left join (
      select t.*
        from public.transactions t
        join public.accounts a on a.id = t.account_id and a.user_id = t.user_id
       where t.status = 'posted'
         and t.type in ('income', 'expense')
         and a.include_in_net_worth
         and a.currency = 'EUR'
    ) t
      on t.occurred_on >= mo.m
     and t.occurred_on <  (mo.m + interval '1 month')::date
   group by mo.m
   order by mo.m
$$;

revoke execute on function public.net_worth_history(date, integer) from public, anon;
grant  execute on function public.net_worth_history(date, integer) to authenticated;
revoke execute on function public.monthly_summary(date, integer) from public, anon;
grant  execute on function public.monthly_summary(date, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Layout del dashboard: array de {id: texto 1-40, visible: booleano}, máx. 20 módulos
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_layout_valid(p_layout jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_layout) = 'array'
     and jsonb_array_length(p_layout) <= 20
     and not exists (
       select 1 from jsonb_array_elements(p_layout) e
        -- is distinct from: un campo ausente da NULL y con <> el elemento pasaría sin comprobarse
        where jsonb_typeof(e) is distinct from 'object'
           or jsonb_typeof(e -> 'id') is distinct from 'string'
           or coalesce(char_length(e ->> 'id'), 0) not between 1 and 40
           or jsonb_typeof(e -> 'visible') is distinct from 'boolean'
     )
$$;

alter table public.dashboard_preferences
  add constraint dashboard_layout_valid check (public.dashboard_layout_valid(layout));
