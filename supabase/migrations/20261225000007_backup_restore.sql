-- =============================================================================
-- Óbolos · Fase 7 — Restauración de copias de seguridad
--
-- La EXPORTACIÓN no necesita SQL nuevo (se lee con RLS tabla a tabla desde la app).
-- Esta migración añade solo la RESTAURACIÓN:
--
--   restore_backup(p_tables jsonb, p_dry_run boolean) → jsonb
--
-- Principios:
--   · NUNCA sobrescribe: solo añade filas cuyo id no existe (ON CONFLICT DO NOTHING).
--     Lo que ya existe se cuenta como "omitido".
--   · Atómica: todo o nada (una función es una transacción). Si cualquier restricción,
--     trigger o clave foránea falla, no se escribe NADA.
--   · Simulacro (p_dry_run = true): ejecuta TODO, con las mismas restricciones y triggers,
--     y lo revierte lanzando el error 'OBDRY' cuyo mensaje es el resumen JSON. Así la
--     validación previa la hace la propia base de datos, no solo la app.
--   · SECURITY INVOKER: respeta RLS. user_id se FUERZA al usuario actual; el user_id de
--     la copia se ignora, así que nadie puede insertar datos en la cuenta de otro.
--   · Categorías: al registrarse se crean unas por defecto. Para no duplicarlas, una
--     categoría de la copia que coincide en (tipo, nombre, padre) con una existente se
--     reutiliza y los movimientos/planes/presupuestos se redirigen a ella.
--   · Sin service_role: solo la clave pública y el usuario autenticado.
--   · No restaura: perfil, preferencias ni historial de importaciones (no son datos
--     financieros; restaurarlos sería sobrescribir ajustes actuales).
-- =============================================================================

create or replace function public.restore_backup(p_tables jsonb, p_dry_run boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_result  jsonb := '{}'::jsonb;
  v_map     jsonb := '{}'::jsonb;           -- id de categoría en la copia → id definitivo
  v_cat     public.categories;
  v_parent  uuid;
  v_target  uuid;
  v_total   integer;
  v_total_src integer;
  v_ins     integer;
  v_cat_ins integer := 0;
  v_cat_tot integer := 0;
  t         text;
  v_remap   text;
  -- orden = dependencias (padres antes que hijos)
  v_order   constant text[] := array[
    'accounts', 'transfers', 'transactions', 'recurring_rules', 'scheduled_transactions',
    'budgets', 'savings_goals', 'goal_contributions', 'debts', 'debt_payments',
    'instruments', 'investment_trades', 'investment_prices', 'fx_rates'];
  v_cat_tables constant text[] := array['transactions', 'recurring_rules', 'scheduled_transactions', 'budgets'];
begin
  if v_uid is null then
    raise exception 'Sesión requerida' using errcode = '28000';
  end if;
  if p_tables is null or jsonb_typeof(p_tables) <> 'object' then
    raise exception 'Copia de seguridad no válida: se esperaba un objeto de tablas' using errcode = '22023';
  end if;

  -- tamaño razonable por tabla (evita payloads absurdos)
  foreach t in array (v_order || array['categories']) loop
    if p_tables ? t then
      if jsonb_typeof(p_tables -> t) <> 'array' then
        raise exception 'Copia de seguridad no válida: % debe ser una lista', t using errcode = '22023';
      end if;
      if jsonb_array_length(p_tables -> t) > 200000 then
        raise exception 'Copia de seguridad demasiado grande en %', t using errcode = '22023';
      end if;
    end if;
  end loop;

  -- 1) Categorías (primero raíces, luego hijas). Reutiliza las equivalentes que ya existan.
  for v_cat in
    select * from jsonb_populate_recordset(null::public.categories, coalesce(p_tables -> 'categories', '[]'::jsonb))
     order by (parent_id is not null), created_at
  loop
    v_cat_tot := v_cat_tot + 1;
    v_parent := case when v_cat.parent_id is null then null
                     else coalesce((v_map ->> v_cat.parent_id::text)::uuid, v_cat.parent_id) end;

    select c.id into v_target from public.categories c
     where c.id = v_cat.id;
    if v_target is null then
      select c.id into v_target from public.categories c
       where c.kind = v_cat.kind
         and lower(btrim(c.name)) = lower(btrim(v_cat.name))
         and c.parent_id is not distinct from v_parent
       order by c.created_at
       limit 1;
    end if;

    if v_target is not null then
      v_map := v_map || jsonb_build_object(v_cat.id::text, v_target);
    else
      insert into public.categories (id, user_id, parent_id, name, kind, icon, color, sort_order, is_archived, created_at, updated_at)
      values (v_cat.id, v_uid, v_parent, v_cat.name, v_cat.kind, v_cat.icon, v_cat.color, v_cat.sort_order,
              v_cat.is_archived, v_cat.created_at, v_cat.updated_at);
      v_map := v_map || jsonb_build_object(v_cat.id::text, v_cat.id);
      v_cat_ins := v_cat_ins + 1;
    end if;
    v_target := null;
  end loop;
  v_result := v_result || jsonb_build_object('categories',
    jsonb_build_object('total', v_cat_tot, 'inserted', v_cat_ins, 'skipped', v_cat_tot - v_cat_ins));

  -- 2) Resto de tablas, en orden de dependencias
  foreach t in array v_order loop
    v_remap := case when t = any (v_cat_tables)
      then format($r$ || jsonb_build_object('category_id',
             case when s.category_id is null then null
                  else coalesce(($3 ->> s.category_id::text)::uuid, s.category_id) end)$r$)
      else '' end;

    execute format($q$
      with src as (
        select r.* from jsonb_populate_recordset(null::public.%1$I, coalesce($1 -> %2$L, '[]'::jsonb)) r
      ),
      ins as (
        insert into public.%1$I
        select (jsonb_populate_record(null::public.%1$I,
                  to_jsonb(s) || jsonb_build_object('user_id', $2) %3$s)).*
          from src s
        on conflict do nothing
        returning 1
      )
      select (select count(*) from src)::integer, (select count(*) from ins)::integer
    $q$, t, t, v_remap)
    into v_total_src, v_ins
    using p_tables, v_uid, v_map;

    -- Si una fila se omitió porque su id YA existe pero NO es visible para este usuario (RLS),
    -- el id pertenece a otra cuenta: es una copia de otro usuario en la misma base. Error claro,
    -- nunca un «todo omitido» engañoso.
    execute format($q$
      select count(*)::integer
        from jsonb_populate_recordset(null::public.%1$I, coalesce($1 -> %2$L, '[]'::jsonb)) s
       where not exists (select 1 from public.%1$I x where x.id = s.id)
    $q$, t, t)
    into v_total
    using p_tables;
    if v_total > 0 then
      raise exception 'La copia contiene % fila(s) de % cuyo id ya pertenece a otra cuenta de esta base de datos. Restáurala en un proyecto nuevo o con el mismo usuario que la creó.', v_total, t
        using errcode = '42501';
    end if;

    v_result := v_result || jsonb_build_object(t,
      jsonb_build_object('total', v_total_src, 'inserted', v_ins, 'skipped', v_total_src - v_ins));
  end loop;

  if p_dry_run then
    -- Revierte TODO y devuelve el resumen en el mensaje del error
    raise exception '%', v_result::text using errcode = 'OBDRY';
  end if;
  return v_result;
end;
$$;

revoke execute on function public.restore_backup(jsonb, boolean) from public, anon;
grant  execute on function public.restore_backup(jsonb, boolean) to authenticated;
