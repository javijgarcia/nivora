-- =============================================================================
-- NIVORA · Migración 0002 · Finanzas básicas (Fase 2)
--
-- ADITIVA: no modifica ni borra datos existentes. Se puede ejecutar sobre la base
-- de datos de la Fase 1 con datos reales.
--
--   1. Etiquetas en movimientos (tags text[])
--   2. Integridad de categorías: un solo nivel, subcategoría del mismo tipo que su
--      padre y el tipo (gasto/ingreso) no se puede cambiar
--   3. Integridad movimiento ↔ categoría: la categoría debe ser del mismo tipo
--   4. search_transactions(): búsqueda + filtros + paginación + totales en UNA consulta
--   5. update_transfer(): edita un traspaso (cabecera + las dos patas) de forma atómica
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Etiquetas
-- ---------------------------------------------------------------------------
create or replace function public.tags_valid(p_tags text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_tags is not null
     and cardinality(p_tags) <= 10
     and not exists (select 1 from unnest(p_tags) t where char_length(t) not between 1 and 30)
$$;

alter table public.transactions
  add column tags text[] not null default '{}'::text[]
  constraint transactions_tags_valid check (public.tags_valid(tags));

-- ---------------------------------------------------------------------------
-- 2. Jerarquía de categorías
-- ---------------------------------------------------------------------------
create or replace function public.categories_enforce_hierarchy()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_parent_kind   public.category_kind;
  v_parent_parent uuid;
  v_found         boolean;
begin
  -- El tipo (gasto/ingreso) es inmutable: cambiarlo reinterpretaría el historial
  if tg_op = 'UPDATE' and new.kind <> old.kind then
    raise exception 'category kind cannot be changed' using errcode = '23514';
  end if;

  if new.parent_id is not null then
    select true, c.kind, c.parent_id
      into v_found, v_parent_kind, v_parent_parent
      from public.categories c
     where c.id = new.parent_id and c.user_id = new.user_id;

    if v_found is not true then
      raise exception 'parent category not found' using errcode = '23503';
    end if;
    if v_parent_parent is not null then
      raise exception 'only one level of subcategories is allowed' using errcode = '23514';
    end if;
    if v_parent_kind <> new.kind then
      raise exception 'subcategory kind must match its parent' using errcode = '23514';
    end if;
    -- Una categoría que ya tiene hijas no puede convertirse en subcategoría
    if tg_op = 'UPDATE' and exists (
      select 1 from public.categories c where c.parent_id = new.id and c.user_id = new.user_id
    ) then
      raise exception 'a category with subcategories cannot become a subcategory' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger categories_enforce_hierarchy
  before insert or update on public.categories
  for each row execute function public.categories_enforce_hierarchy();

-- ---------------------------------------------------------------------------
-- 3. La categoría de un movimiento debe ser de su mismo tipo
-- ---------------------------------------------------------------------------
create or replace function public.transactions_check_category_kind()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_kind public.category_kind;
begin
  if new.category_id is not null then
    select c.kind into v_kind
      from public.categories c
     where c.id = new.category_id and c.user_id = new.user_id;
    if v_kind is null or v_kind::text <> new.type::text then
      raise exception 'category kind does not match transaction type' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger transactions_check_category_kind
  before insert or update of category_id, type on public.transactions
  for each row execute function public.transactions_check_category_kind();

-- ---------------------------------------------------------------------------
-- 4. Búsqueda de movimientos
--    Una sola fuente de verdad para filtros, paginación y totales.
--    SECURITY INVOKER → RLS aplica: solo se ven los movimientos propios.
--    Los totales (count/ingresos/gastos) se calculan sobre TODO el conjunto
--    filtrado, no solo sobre la página. Solo suman movimientos realizados
--    (posted); los traspasos nunca son ingreso ni gasto.
-- ---------------------------------------------------------------------------
create or replace function public.search_transactions(
  p_q           text                      default null,
  p_type        public.transaction_type   default null,
  p_account_id  uuid                      default null,
  p_category_id uuid                      default null,
  p_status      public.transaction_status default null,
  p_from        date                      default null,
  p_to          date                      default null,
  p_limit       integer                   default 40,
  p_offset      integer                   default 0
)
returns table (
  id                 uuid,
  account_id         uuid,
  category_id        uuid,
  type               public.transaction_type,
  status             public.transaction_status,
  amount             numeric,
  description        text,
  notes              text,
  tags               text[],
  occurred_on        date,
  transfer_id        uuid,
  transfer_direction public.transfer_direction,
  created_at         timestamptz,
  total_count        bigint,
  total_income       numeric,
  total_expense      numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered as (
    select t.*
      from public.transactions t
     where (nullif(btrim(p_q), '') is null
            -- position() en vez de ILIKE: % y _ se buscan literalmente
            or position(lower(btrim(p_q)) in lower(
                 t.description || ' ' || coalesce(t.notes, '') || ' ' || array_to_string(t.tags, ' ')
               )) > 0)
       and (p_type        is null or t.type = p_type)
       and (p_account_id  is null or t.account_id = p_account_id)
       and (p_status      is null or t.status = p_status)
       and (p_from        is null or t.occurred_on >= p_from)
       and (p_to          is null or t.occurred_on <= p_to)
       and (p_category_id is null
            or t.category_id = p_category_id
            or t.category_id in (select c.id from public.categories c where c.parent_id = p_category_id))
  )
  select f.id, f.account_id, f.category_id, f.type, f.status, f.amount, f.description, f.notes, f.tags,
         f.occurred_on, f.transfer_id, f.transfer_direction, f.created_at,
         count(*) over ()                                                                          as total_count,
         coalesce(sum(f.amount) filter (where f.type = 'income'  and f.status = 'posted') over (), 0) as total_income,
         coalesce(sum(f.amount) filter (where f.type = 'expense' and f.status = 'posted') over (), 0) as total_expense
    from filtered f
   order by f.occurred_on desc, f.created_at desc, f.id
   limit  greatest(1, least(coalesce(p_limit, 40), 200))
  offset greatest(0, coalesce(p_offset, 0))
$$;

grant execute on function public.search_transactions(text, public.transaction_type, uuid, uuid, public.transaction_status, date, date, integer, integer) to authenticated;
revoke execute on function public.search_transactions(text, public.transaction_type, uuid, uuid, public.transaction_status, date, date, integer, integer) from public, anon;

-- ---------------------------------------------------------------------------
-- 5. Editar un traspaso (atómico)
-- ---------------------------------------------------------------------------
create or replace function public.update_transfer(
  p_id               uuid,
  p_from_account_id  uuid,
  p_to_account_id    uuid,
  p_amount           numeric,
  p_occurred_on      date,
  p_description      text default '',
  p_notes            text default null
)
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

  update public.transfers
     set from_account_id = p_from_account_id,
         to_account_id   = p_to_account_id,
         amount          = p_amount,
         occurred_on     = p_occurred_on,
         notes           = p_notes
   where id = p_id and user_id = v_user;
  if not found then
    raise exception 'transfer not found' using errcode = 'P0002';
  end if;

  update public.transactions
     set account_id  = p_from_account_id,
         amount      = p_amount,
         occurred_on = p_occurred_on,
         description = coalesce(p_description, '')
   where transfer_id = p_id and user_id = v_user and transfer_direction = 'out';

  update public.transactions
     set account_id  = p_to_account_id,
         amount      = p_amount,
         occurred_on = p_occurred_on,
         description = coalesce(p_description, '')
   where transfer_id = p_id and user_id = v_user and transfer_direction = 'in';
end;
$$;

revoke execute on function public.update_transfer(uuid, uuid, uuid, numeric, date, text, text) from public, anon;
grant  execute on function public.update_transfer(uuid, uuid, uuid, numeric, date, text, text) to authenticated;
