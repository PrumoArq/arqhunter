-- ============================================================
-- skadi — Conector Claude / Codex (MCP) — rode no SQL Editor do Supabase
-- ------------------------------------------------------------
-- Cada usuário gera uma CHAVE no skadi (botão "Claude / Codex" na barra
-- lateral). Essa chave vai dentro do link do conector que você cola no
-- Claude ou no Codex. Com ela, o seu Claude/Codex consegue:
--   • listar e ler os leads do SEU CRM
--   • publicar o site gerado e ligar a prévia no lead (aparece sozinho)
--   • mudar a etapa do lead e ler os pedidos de ajuste do cliente
--
-- Segurança: o servidor do conector NÃO usa a chave service_role.
-- Ele só chama as funções abaixo, e elas só funcionam com uma chave
-- válida (não revogada). Cada chave só enxerga os dados do próprio dono.
-- Seguro rodar de novo.
-- ============================================================

-- 1) chaves do conector (uma ativa por usuário; dá pra revogar e gerar outra)
create table if not exists public.mcp_keys (
  key          text primary key default ('sk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  owner        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  last_client  text,                          -- "claude-ai", "codex"… (quem chamou por último)
  revoked      boolean not null default false
);
create index if not exists mcp_keys_owner_idx on public.mcp_keys (owner);

alter table public.mcp_keys enable row level security;
drop policy if exists "mcp_keys_own" on public.mcp_keys;
create policy "mcp_keys_own" on public.mcp_keys
  for all using (owner = auth.uid()) with check (owner = auth.uid());
grant select, insert, update, delete on public.mcp_keys to authenticated;

-- 2) helper: chave → dono (e marca o último uso). Só usado pelas funções abaixo.
create or replace function public.mcp_owner(p_key text, p_client text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  update public.mcp_keys
     set last_used_at = now(), last_client = coalesce(left(p_client, 60), last_client)
   where key = p_key and not revoked
  returning owner into v_owner;
  if v_owner is null then raise exception 'chave do conector inválida ou revogada'; end if;
  return v_owner;
end $$;

-- 3) quem sou eu (pra testar a conexão)
create or replace function public.mcp_whoami(p_key text, p_client text default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_email text; v_n int;
begin
  v_owner := public.mcp_owner(p_key, p_client);
  select email into v_email from auth.users where id = v_owner;
  select count(*) into v_n from public.crm_leads where owner = v_owner;
  return json_build_object('email', v_email, 'leads', v_n);
end $$;

-- 4) listar leads do CRM (filtro opcional por etapa e por texto)
create or replace function public.mcp_list_leads(p_key text, p_stage text default null, p_q text default null, p_limit int default 30)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  v_owner := public.mcp_owner(p_key);
  return coalesce((
    select json_agg(x) from (
      select l.ext_id as id, l.stage,
             l.prospect->>'nome' as nome, l.prospect->>'categoria' as categoria, l.prospect->>'cidade' as cidade,
             l.prospect->>'site' as site, l.prospect->>'previewUrl' as preview_url, l.updated_at
        from public.crm_leads l
       where l.owner = v_owner
         and (p_stage is null or p_stage = '' or l.stage = p_stage)
         and (p_q is null or p_q = '' or l.prospect->>'nome' ilike '%' || p_q || '%'
              or l.prospect->>'categoria' ilike '%' || p_q || '%' or l.prospect->>'cidade' ilike '%' || p_q || '%')
       order by l.updated_at desc
       limit least(greatest(coalesce(p_limit, 30), 1), 100)
    ) x), '[]'::json);
end $$;

-- 5) ler um lead completo (por id, ou pelo nome se não achar o id)
create or replace function public.mcp_get_lead(p_key text, p_id text)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_row public.crm_leads;
begin
  v_owner := public.mcp_owner(p_key);
  select * into v_row from public.crm_leads where owner = v_owner and ext_id = p_id;
  if v_row.id is null then
    select * into v_row from public.crm_leads
     where owner = v_owner and prospect->>'nome' ilike '%' || p_id || '%'
     order by updated_at desc limit 1;
  end if;
  if v_row.id is null then return null; end if;
  return json_build_object('id', v_row.ext_id, 'stage', v_row.stage, 'prospect', v_row.prospect, 'updated_at', v_row.updated_at);
end $$;

-- 6) ligar a prévia publicada no lead (+ coloca o site no quadro "Sites" em Construção)
create or replace function public.mcp_set_preview(p_key text, p_id text, p_url text, p_slug text)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_n int := 0;
begin
  v_owner := public.mcp_owner(p_key);
  if p_slug !~ '^[a-z0-9][a-z0-9-]{0,80}$' then raise exception 'slug inválido'; end if;
  if p_id is not null and p_id <> '' then
    update public.crm_leads
       set prospect = jsonb_set(prospect, '{previewUrl}', to_jsonb(left(p_url, 300)), true)
     where owner = v_owner and ext_id = p_id;
    get diagnostics v_n = row_count;
  end if;
  insert into public.site_board (owner, slug, stage) values (v_owner, p_slug, 'construcao')
  on conflict (owner, slug) do update set hidden = false;
  return json_build_object('lead_atualizado', v_n > 0);
end $$;

-- 7) mudar a etapa do lead no CRM
create or replace function public.mcp_set_stage(p_key text, p_id text, p_stage text)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_n int;
begin
  v_owner := public.mcp_owner(p_key);
  if p_stage not in ('novo','diagnostico','abordado','conversa','followup','fechado','descartado') then
    raise exception 'etapa inválida';
  end if;
  update public.crm_leads set stage = p_stage where owner = v_owner and ext_id = p_id;
  get diagnostics v_n = row_count;
  return json_build_object('ok', v_n > 0);
end $$;

-- 8) pedidos de ajuste que o cliente deixou no link de revisão de um site
create or replace function public.mcp_site_requests(p_key text, p_slug text, p_only_open boolean default true)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  v_owner := public.mcp_owner(p_key);
  return coalesce((
    select json_agg(json_build_object('n', q.n, 'rodada', q.round, 'pedido', q.note, 'alvo', q.target,
                                      'foto', q.image_url, 'status', q.status) order by q.n)
      from public.site_requests q join public.site_reviews r on r.token = q.token
     where r.owner = v_owner and r.slug = p_slug
       and (not p_only_open or q.status = 'aberto')
  ), '[]'::json);
end $$;

-- 8b) esse site (/p/<slug>/) é seu? (pra não sobrescrever site de outra pessoa)
create or replace function public.mcp_owns_slug(p_key text, p_slug text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  v_owner := public.mcp_owner(p_key);
  return exists (select 1 from public.site_board   where owner = v_owner and slug = p_slug)
      or exists (select 1 from public.site_reviews where owner = v_owner and slug = p_slug)
      or exists (select 1 from public.crm_leads    where owner = v_owner and prospect->>'previewUrl' like '%/p/' || p_slug || '/%');
end $$;

-- 9) só essas funções ficam expostas (com a chave certa) pro servidor do conector
revoke all on function public.mcp_owner(text, text) from public, anon, authenticated;
revoke all on function public.mcp_whoami(text, text) from public;
revoke all on function public.mcp_list_leads(text, text, text, int) from public;
revoke all on function public.mcp_get_lead(text, text) from public;
revoke all on function public.mcp_set_preview(text, text, text, text) from public;
revoke all on function public.mcp_set_stage(text, text, text) from public;
revoke all on function public.mcp_site_requests(text, text, boolean) from public;
revoke all on function public.mcp_owns_slug(text, text) from public;
grant execute on function public.mcp_whoami(text, text) to anon, authenticated;
grant execute on function public.mcp_list_leads(text, text, text, int) to anon, authenticated;
grant execute on function public.mcp_get_lead(text, text) to anon, authenticated;
grant execute on function public.mcp_set_preview(text, text, text, text) to anon, authenticated;
grant execute on function public.mcp_set_stage(text, text, text) to anon, authenticated;
grant execute on function public.mcp_site_requests(text, text, boolean) to anon, authenticated;
grant execute on function public.mcp_owns_slug(text, text) to anon, authenticated;
