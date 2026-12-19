-- ============================================================
-- skadi — LISTA DA SEMANA (busca automática de segunda-feira)
-- ------------------------------------------------------------
-- Rode UMA vez no Supabase → SQL Editor, DEPOIS do whatsapp.sql
-- (pode rodar de novo sem problema).
--
-- Toda segunda, antes do disparo, o servidor busca empresas novas da
-- construção civil pelo Brasil e coloca em "Novos" no CRM.
-- Quantas: pessoas novas por dia × 6 (30 × 6 = 180).
-- ============================================================

alter table public.wa_config add column if not exists busca_on     boolean not null default true;
alter table public.wa_config add column if not exists busca_pos    int not null default 0;     -- onde parou na volta pelo Brasil
alter table public.wa_config add column if not exists busca_semana date;                       -- segunda-feira da última lista
alter table public.wa_config add column if not exists busca_n      int not null default 0;     -- quantos entraram nessa semana
alter table public.wa_config add column if not exists busca_at     timestamptz;
alter table public.wa_config add column if not exists busca_note   text;

-- o que o servidor precisa saber antes de buscar (e quem NÃO pode repetir)
create or replace function public.wa_busca_plan(p_key text)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_out json;
begin
  v_owner := public.wa_owner_run(p_key);
  select json_build_object(
    'on', c.busca_on, 'daily_limit', c.daily_limit, 'pos', c.busca_pos,
    'semana', c.busca_semana, 'n', c.busca_n, 'notify_number', c.notify_number,
    'ids', coalesce((select json_agg(l.ext_id) from public.crm_leads l where l.owner = v_owner), '[]'::json),
    'phones', coalesce((select json_agg(distinct t.f) from (
        select regexp_replace(coalesce(nullif(l.prospect->>'whatsapp', ''), l.prospect->>'telefone', ''), '\D', '', 'g') as f
          from public.crm_leads l where l.owner = v_owner
        union select m.phone from public.wa_messages m where m.owner = v_owner   -- já chamado, mesmo que o lead tenha sido apagado
        union select o.phone from public.wa_optout o where o.owner = v_owner     -- pediu pra sair
      ) t where coalesce(t.f, '') <> ''), '[]'::json)
  ) into v_out from public.wa_config c where c.owner = v_owner;
  return v_out;
end $$;

-- coloca os leads em "Novos" (nunca mexe em quem já está no CRM) e anota o andamento
create or replace function public.wa_busca_add(p_key text, p_semana date, p_pos int, p_leads jsonb, p_note text)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_n int := 0; v_total int;
begin
  v_owner := public.wa_owner_run(p_key);
  insert into public.crm_leads (owner, ext_id, stage, prospect)
  select v_owner, x->>'id', 'novo', x
    from jsonb_array_elements(coalesce(p_leads, '[]'::jsonb)) x
   where nullif(x->>'id', '') is not null
  on conflict (owner, ext_id) do nothing;
  get diagnostics v_n = row_count;
  update public.wa_config
     set busca_n      = case when busca_semana = p_semana then busca_n else 0 end + v_n,
         busca_semana = p_semana,
         busca_pos    = greatest(busca_pos, coalesce(p_pos, 0)),
         busca_at     = now(),
         busca_note   = coalesce(left(p_note, 300), busca_note)
   where owner = v_owner
   returning busca_n into v_total;
  return json_build_object('added', v_n, 'n', v_total);
end $$;

revoke all on function public.wa_busca_plan(text) from public;
revoke all on function public.wa_busca_add(text, date, int, jsonb, text) from public;
grant execute on function public.wa_busca_plan(text) to anon, authenticated;
grant execute on function public.wa_busca_add(text, date, int, jsonb, text) to anon, authenticated;
