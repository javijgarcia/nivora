-- =============================================================================
-- NIVORA · Migración 0004 · Importación CSV/Excel (Fase 4)
--
-- ADITIVA: no modifica ni borra datos existentes. Ejecutar DESPUÉS de 0002 y 0003.
--
--   1. import_batches  — una fila por importación (historial)
--   2. import_rows     — resultado fila a fila (importada / duplicada / rechazada)
--   3. transactions.import_batch_id + import_fingerprint (+ índice único parcial)
--   4. import_transactions() — importación ATÓMICA e idempotente (todo o nada)
--   5. revert_import()       — deshace una importación completa
--
-- Garantías:
--   · Todo o nada: la función es una sola transacción; si algo falla no queda
--     ninguna fila a medias (ni movimientos, ni lote, ni historial).
--   · Idempotente: reenviar el mismo p_batch_id devuelve el resultado original.
--   · No duplica: índice único parcial sobre (usuario, cuenta, huella). La huella
--     incluye un contador de ocurrencia, así que dos filas idénticas LEGÍTIMAS
--     del mismo extracto (dos cafés iguales el mismo día) sí se importan.
--   · SECURITY INVOKER: RLS sigue aplicando; nada usa la service_role.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Prerrequisito: clave única (user_id, id) en transactions para FKs compuestas
-- ---------------------------------------------------------------------------
alter table public.transactions
  add constraint transactions_user_id_id_key unique (user_id, id);

-- ---------------------------------------------------------------------------
-- 1. Lotes de importación
-- ---------------------------------------------------------------------------
create type public.import_status     as enum ('completed', 'reverted');
create type public.import_row_status as enum ('imported', 'duplicate', 'rejected');

create table public.import_batches (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id       uuid not null,
  source           text not null check (source in ('csv', 'xlsx')),
  file_name        text not null check (char_length(file_name) between 1 and 255),
  status           public.import_status not null default 'completed',
  total_rows       integer not null check (total_rows >= 0),
  imported_count   integer not null check (imported_count >= 0),
  duplicate_count  integer not null check (duplicate_count >= 0),
  rejected_count   integer not null check (rejected_count >= 0),
  created_at       timestamptz not null default now(),
  reverted_at      timestamptz,
  unique (user_id, id),
  foreign key (user_id, account_id) references public.accounts (user_id, id) on delete restrict,
  check (total_rows = imported_count + duplicate_count + rejected_count),
  check ((status = 'reverted') = (reverted_at is not null))
);
create index import_batches_user_idx on public.import_batches (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Filas del lote (registro auditable de lo importado y lo descartado)
-- ---------------------------------------------------------------------------
create table public.import_rows (
  id              bigint generated always as identity primary key,
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  batch_id        uuid not null,
  row_number      integer not null check (row_number >= 1),
  status          public.import_row_status not null,
  reason          text check (reason is null or char_length(reason) <= 200),
  occurred_on     date,
  amount          numeric(14,2),         -- con signo: + ingreso, − gasto
  description     text check (description is null or char_length(description) <= 200),
  transaction_id  uuid,
  foreign key (user_id, batch_id)       references public.import_batches (user_id, id) on delete cascade,
  foreign key (user_id, transaction_id) references public.transactions (user_id, id)  on delete set null (transaction_id)
);
create index import_rows_batch_idx on public.import_rows (batch_id, row_number);

-- ---------------------------------------------------------------------------
-- 3. Trazabilidad en movimientos + protección contra duplicados
-- ---------------------------------------------------------------------------
alter table public.transactions
  add column import_batch_id    uuid,
  add column import_fingerprint text check (import_fingerprint is null or char_length(import_fingerprint) <= 120);

alter table public.transactions
  add constraint transactions_import_batch_fk
  foreign key (user_id, import_batch_id) references public.import_batches (user_id, id)
  on delete set null (import_batch_id);

create index transactions_import_batch_idx on public.transactions (import_batch_id) where import_batch_id is not null;

-- Un mismo movimiento de extracto (cuenta + huella con ocurrencia) solo puede existir una vez.
create unique index transactions_import_fingerprint_uq
  on public.transactions (user_id, account_id, import_fingerprint)
  where import_fingerprint is not null;

-- ---------------------------------------------------------------------------
-- RLS y privilegios
-- ---------------------------------------------------------------------------
alter table public.import_batches enable row level security;
alter table public.import_rows    enable row level security;

create policy import_batches_all on public.import_batches for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy import_rows_all on public.import_rows for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.import_batches, public.import_rows from anon, public;
-- El historial no se borra desde la app: los lotes solo se "revierten".
grant select, insert, update on public.import_batches to authenticated;
grant select, insert         on public.import_rows    to authenticated;

-- ---------------------------------------------------------------------------
-- 4. import_transactions: importación atómica e idempotente
--
--   p_rows    [{row, date, type('income'|'expense'), amount('12.50' > 0), description,
--               category_id|null, fingerprint|null}]            → se insertan
--   p_skipped [{row, status('duplicate'|'rejected'), reason, date?, amount?, description?}]
--                                                               → solo se registran
--   Devuelve {batch_id, imported, duplicates, rejected, already_done}
-- ---------------------------------------------------------------------------
create or replace function public.import_transactions(
  p_batch_id    uuid,
  p_account_id  uuid,
  p_source      text,
  p_file_name   text,
  p_rows        jsonb,
  p_skipped     jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user       uuid := auth.uid();
  v_existing   public.import_batches%rowtype;
  v_imported   integer;
  v_duplicates integer;
  v_rejected   integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Idempotencia: el mismo lote reenviado devuelve el resultado original
  select * into v_existing from public.import_batches where id = p_batch_id and user_id = v_user;
  if found then
    return jsonb_build_object(
      'batch_id', v_existing.id, 'imported', v_existing.imported_count,
      'duplicates', v_existing.duplicate_count, 'rejected', v_existing.rejected_count,
      'already_done', true);
  end if;

  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_typeof(p_skipped) is distinct from 'array' then
    raise exception 'rows must be arrays' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) + jsonb_array_length(p_skipped) > 10000 then
    raise exception 'too many rows' using errcode = '54000';
  end if;
  if jsonb_array_length(p_rows) + jsonb_array_length(p_skipped) = 0 then
    raise exception 'nothing to import' using errcode = '22023';
  end if;

  perform 1 from public.accounts where id = p_account_id and user_id = v_user and not is_archived;
  if not found then
    raise exception 'account not found or archived' using errcode = '23503';
  end if;

  v_imported   := jsonb_array_length(p_rows);
  v_duplicates := (select count(*) from jsonb_array_elements(p_skipped) e where e->>'status' = 'duplicate');
  v_rejected   := (select count(*) from jsonb_array_elements(p_skipped) e where e->>'status' = 'rejected');
  if v_duplicates + v_rejected <> jsonb_array_length(p_skipped) then
    raise exception 'invalid skipped status' using errcode = '22023';
  end if;

  insert into public.import_batches
    (id, user_id, account_id, source, file_name, total_rows, imported_count, duplicate_count, rejected_count)
  values
    (p_batch_id, v_user, p_account_id, p_source, left(p_file_name, 255),
     v_imported + v_duplicates + v_rejected, v_imported, v_duplicates, v_rejected);

  -- Movimientos + registro de filas importadas (mismo id generado una sola vez)
  with src as (
    select gen_random_uuid() as id, r.*
      from jsonb_to_recordset(p_rows) as r(
        "row" integer, "date" date, "type" text, amount numeric,
        description text, category_id uuid, fingerprint text)
  ), ins as (
    insert into public.transactions
      (id, user_id, account_id, category_id, type, status, amount, description, occurred_on,
       import_batch_id, import_fingerprint)
    select s.id, v_user, p_account_id, s.category_id, s."type"::public.transaction_type, 'posted',
           s.amount, left(coalesce(s.description, ''), 200), s."date", p_batch_id, s.fingerprint
      from src s
     where s."type" in ('income', 'expense')
    returning id
  )
  insert into public.import_rows (user_id, batch_id, row_number, status, occurred_on, amount, description, transaction_id)
  select v_user, p_batch_id, s."row", 'imported', s."date",
         case when s."type" = 'expense' then -s.amount else s.amount end,
         left(coalesce(s.description, ''), 200), s.id
    from src s;

  -- Garantía extra: cualquier tipo no permitido (p. ej. 'transfer') aborta TODO
  if (select count(*) from public.transactions where import_batch_id = p_batch_id and user_id = v_user) <> v_imported then
    raise exception 'invalid row type' using errcode = '22023';
  end if;

  insert into public.import_rows (user_id, batch_id, row_number, status, reason, occurred_on, amount, description)
  select v_user, p_batch_id, e."row", e.status::public.import_row_status, left(e.reason, 200),
         e."date", e.amount, left(e.description, 200)
    from jsonb_to_recordset(p_skipped) as e("row" integer, status text, reason text, "date" date, amount numeric, description text);

  return jsonb_build_object(
    'batch_id', p_batch_id, 'imported', v_imported,
    'duplicates', v_duplicates, 'rejected', v_rejected, 'already_done', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. revert_import: borra los movimientos del lote y lo marca como revertido
-- ---------------------------------------------------------------------------
create or replace function public.revert_import(p_batch_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_status  public.import_status;
  v_deleted integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select status into v_status from public.import_batches where id = p_batch_id and user_id = v_user for update;
  if not found then
    raise exception 'import not found' using errcode = 'P0002';
  end if;
  if v_status = 'reverted' then
    return 0;          -- idempotente
  end if;

  delete from public.transactions where import_batch_id = p_batch_id and user_id = v_user;
  get diagnostics v_deleted = row_count;

  update public.import_batches set status = 'reverted', reverted_at = now() where id = p_batch_id and user_id = v_user;
  return v_deleted;
end;
$$;

revoke execute on function public.import_transactions(uuid, uuid, text, text, jsonb, jsonb) from public, anon;
grant  execute on function public.import_transactions(uuid, uuid, text, text, jsonb, jsonb) to authenticated;
revoke execute on function public.revert_import(uuid) from public, anon;
grant  execute on function public.revert_import(uuid) to authenticated;
