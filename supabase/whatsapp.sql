-- ============================================================
-- skadi — PROSPECÇÃO AUTOMÁTICA POR WHATSAPP (uazapi + RoiData)
-- ------------------------------------------------------------
-- Rode UMA vez no Supabase → SQL Editor (pode rodar de novo sem problema).
--
-- O que cria:
--   wa_config   → liga/desliga, limite por dia, seu nome, seu WhatsApp de avisos,
--                 valor do site e as 2 chaves do robô (run_key e hook_key)
--   wa_messages → tudo o que o robô mandou e o que os leads responderam
--   wa_optout   → quem pediu pra não receber mais mensagens
--   funções     → usadas pelo servidor (api/wa-*.js) com a chave do robô.
--                 NÃO usa a chave service_role.
-- ============================================================

-- 1) configuração (uma linha por usuário)
create table if not exists public.wa_config (
  owner         uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  enabled       boolean not null default false,
  daily_limit   int not null default 30 check (daily_limit between 1 and 60),
  sender_name   text,
  notify_number text,
  site_value    numeric(12,2),
  run_key       text not null unique default ('wr_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  hook_key      text not null unique default ('wh_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  last_run_at   timestamptz,
  last_run_note text,
  created_at    timestamptz not null default now()
);
-- fluxo de mensagens editável (vazio = texto padrão do skadi)
alter table public.wa_config add column if not exists msg_d0   text;
alter table public.wa_config add column if not exists msg_d3   text;
alter table public.wa_config add column if not exists msg_d7   text;
alter table public.wa_config add column if not exists d3_on    boolean not null default true;
alter table public.wa_config add column if not exists d7_on    boolean not null default true;
alter table public.wa_config add column if not exists d3_after int not null default 3;
alter table public.wa_config add column if not exists d7_after int not null default 7;
-- sequência que sai quando o lead responde o "oi" (cada parágrafo = uma mensagem)
alter table public.wa_config add column if not exists msg_pitch text;
alter table public.wa_config add column if not exists pitch_on  boolean not null default true;
alter table public.wa_config alter column daily_limit set default 30;
alter table public.wa_config enable row level security;
drop policy if exists "wa_config_own" on public.wa_config;
create policy "wa_config_own" on public.wa_config
  for all using (owner = auth.uid()) with check (owner = auth.uid());
grant select, insert, update on public.wa_config to authenticated;

-- 2) mensagens (enviadas pelo robô e respostas dos leads)
create table if not exists public.wa_messages (
  id         bigint generated always as identity primary key,
  owner      uuid not null references auth.users (id) on delete cascade,
  lead_id    uuid references public.crm_leads (id) on delete set null,
  phone      text,                 -- só dígitos, com 55
  jid        text,                 -- id do contato no WhatsApp (…@s.whatsapp.net)
  lid        text,                 -- id alternativo do WhatsApp (…@lid)
  direction  text not null check (direction in ('out', 'in')),
  step       text,                 -- d0 | d3 | d7 | sem_wa | lbl | pitch | pitch_txt | notified | null (resposta)
  body       text,
  wa_id      text,                 -- id da mensagem no WhatsApp (evita duplicar)
  created_at timestamptz not null default now()
);
create unique index if not exists wa_messages_waid_uq on public.wa_messages (owner, wa_id) where wa_id is not null;
-- marcadores que só podem acontecer uma vez por lead (sequência enviada / você avisado)
create unique index if not exists wa_messages_once_uq on public.wa_messages (owner, lead_id, step) where step in ('pitch', 'notified');
create index if not exists wa_messages_lead_idx on public.wa_messages (owner, lead_id, created_at desc);
create index if not exists wa_messages_jid_idx on public.wa_messages (owner, jid);
create index if not exists wa_messages_lid_idx on public.wa_messages (owner, lid);
create index if not exists wa_messages_phone_idx on public.wa_messages (owner, phone);
alter table public.wa_messages enable row level security;
drop policy if exists "wa_messages_own" on public.wa_messages;
create policy "wa_messages_own" on public.wa_messages for select using (owner = auth.uid());
grant select on public.wa_messages to authenticated;

-- 3) quem pediu pra sair
create table if not exists public.wa_optout (
  owner      uuid not null references auth.users (id) on delete cascade,
  phone      text not null,
  created_at timestamptz not null default now(),
  primary key (owner, phone)
);
alter table public.wa_optout enable row level security;
drop policy if exists "wa_optout_own" on public.wa_optout;
create policy "wa_optout_own" on public.wa_optout for select using (owner = auth.uid());
grant select on public.wa_optout to authenticated;

-- 4) helper: chave do robô → dono (só usado pelas funções abaixo)
create or replace function public.wa_owner_run(p_key text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  select owner into v_owner from public.wa_config where run_key = p_key;
  if v_owner is null then raise exception 'chave do robô inválida'; end if;
  return v_owner;
end $$;

-- 5) quem é o dono da chave do robô (o servidor confere se é você logado)
create or replace function public.wa_whoami(p_key text)
returns uuid language sql security definer set search_path = public as $$
  select public.wa_owner_run(p_key);
$$;

-- 6) plano do dia: config + follow-ups vencidos + leads novos + o que falta etiquetar
create or replace function public.wa_plan(p_key text)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_cfg public.wa_config; v_today int; v_out json;
begin
  v_owner := public.wa_owner_run(p_key);
  select * into v_cfg from public.wa_config where owner = v_owner;

  select count(*) into v_today from public.wa_messages
   where owner = v_owner and direction = 'out' and step in ('d0', 'd3', 'd7')
     and created_at >= (date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo');

  with hist as (
    select m.lead_id,
           max(m.created_at) filter (where m.direction = 'out' and m.step in ('d0', 'd3', 'd7')) as last_out_at,
           (array_agg(m.step order by m.created_at desc) filter (where m.direction = 'out' and m.step in ('d0', 'd3', 'd7', 'sem_wa')))[1] as last_step,
           bool_or(m.direction = 'in') as replied,
           bool_or(m.step = 'lbl') as labeled,
           (array_agg(m.jid order by m.created_at desc) filter (where m.jid is not null))[1] as jid,
           (array_agg(m.phone order by m.created_at desc) filter (where m.phone is not null))[1] as phone
      from public.wa_messages m
     where m.owner = v_owner and m.lead_id is not null
     group by m.lead_id
  )
  select json_build_object(
    'config', json_build_object(
      'enabled', v_cfg.enabled, 'daily_limit', v_cfg.daily_limit, 'sender_name', v_cfg.sender_name,
      'notify_number', v_cfg.notify_number, 'site_value', v_cfg.site_value, 'hook_key', v_cfg.hook_key,
      'msg_d0', v_cfg.msg_d0, 'msg_d3', v_cfg.msg_d3, 'msg_d7', v_cfg.msg_d7),
    'sent_today', v_today,
    'optout', coalesce((select json_agg(o.phone) from public.wa_optout o where o.owner = v_owner), '[]'::json),
    'followups', coalesce((
      select json_agg(json_build_object(
               'id', l.id, 'ext_id', l.ext_id, 'stage', l.stage, 'prospect', l.prospect, 'roidata_id', l.roidata_id,
               'next', case when h.last_step = 'd0' and v_cfg.d3_on then 'd3' else 'd7' end, 'jid', h.jid, 'phone', h.phone))
        from public.crm_leads l join hist h on h.lead_id = l.id
       where l.owner = v_owner and not coalesce(h.replied, false)
         and l.stage in ('abordado', 'followup')
         and (   (h.last_step = 'd0' and v_cfg.d3_on
                  and h.last_out_at < now() - make_interval(days => greatest(1, v_cfg.d3_after)) + interval '2 hours')
              or (h.last_step = 'd0' and not v_cfg.d3_on and v_cfg.d7_on
                  and h.last_out_at < now() - make_interval(days => greatest(1, v_cfg.d7_after)) + interval '2 hours')
              or (h.last_step = 'd3' and v_cfg.d7_on
                  and h.last_out_at < now() - make_interval(days => greatest(1, v_cfg.d7_after - v_cfg.d3_after)) + interval '2 hours'))
         and not exists (select 1 from public.wa_optout o where o.owner = v_owner and o.phone = h.phone)
    ), '[]'::json),
    'to_label', coalesce((
      select json_agg(json_build_object('id', h.lead_id, 'jid', h.jid, 'phone', h.phone))
        from hist h
       where h.last_step in ('d0', 'd3', 'd7') and not coalesce(h.labeled, false)
         and h.last_out_at < now() - interval '30 minutes'
    ), '[]'::json),
    'fresh', coalesce((
      select json_agg(s.x) from (
        select json_build_object('id', l.id, 'ext_id', l.ext_id, 'stage', l.stage, 'prospect', l.prospect, 'roidata_id', l.roidata_id) as x
          from public.crm_leads l
         where l.owner = v_owner and l.stage in ('novo', 'diagnostico')
           and not exists (select 1 from public.wa_messages m where m.owner = v_owner and m.lead_id = l.id)
           and coalesce(nullif(l.prospect->>'whatsapp', ''), nullif(l.prospect->>'telefone', '')) is not null
         order by l.created_at
         limit 300) s
    ), '[]'::json)
  ) into v_out;
  return v_out;
end $$;

-- 7) registra o que o robô mandou e anda a etapa no CRM do skadi
create or replace function public.wa_log(p_key text, p_rows jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; r jsonb; v_lead uuid; v_n int := 0;
begin
  v_owner := public.wa_owner_run(p_key);
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_lead := nullif(r->>'lead_id', '')::uuid;
    if v_lead is not null and not exists (select 1 from public.crm_leads where id = v_lead and owner = v_owner) then
      continue;
    end if;
    insert into public.wa_messages (owner, lead_id, phone, jid, lid, direction, step, body, wa_id)
    values (v_owner, v_lead, r->>'phone', r->>'jid', r->>'lid', coalesce(r->>'direction', 'out'), r->>'step',
            left(r->>'body', 4000), nullif(r->>'wa_id', ''))
    on conflict do nothing;
    v_n := v_n + 1;
    if v_lead is not null then
      if r->>'step' = 'd0' then
        update public.crm_leads set stage = 'abordado' where id = v_lead and stage in ('novo', 'diagnostico');
      elsif r->>'step' in ('d3', 'd7') then
        update public.crm_leads set stage = 'followup' where id = v_lead and stage = 'abordado';
      end if;
      if nullif(r->>'roidata_id', '') is not null then
        update public.crm_leads set roidata_id = r->>'roidata_id' where id = v_lead and roidata_id is null;
      end if;
    end if;
  end loop;
  return json_build_object('ok', true, 'n', v_n);
end $$;

-- 8) anota como foi a última rodada (aparece na janela do WhatsApp)
create or replace function public.wa_run_note(p_key text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.wa_config set last_run_at = now(), last_run_note = left(p_note, 500)
   where owner = public.wa_owner_run(p_key);
end $$;

-- 9) chegou mensagem de um lead (webhook da uazapi)
create or replace function public.wa_inbound(p_hook text, p_jid text, p_phone text, p_body text, p_wa_id text)
returns json language plpgsql security definer set search_path = public as $$
declare v_cfg public.wa_config; v_lead uuid; v_phone text; v_jid text; v_ins int; v_prev int;
        v_optout boolean := false; v_name text; v_stage text; v_roi text; v_labeled boolean;
        v_action text := 'none'; v_prospect jsonb;
begin
  select * into v_cfg from public.wa_config where hook_key = p_hook;
  if v_cfg.owner is null then raise exception 'chave do webhook inválida'; end if;

  -- só reage a quem o robô abordou (o resto do seu WhatsApp é ignorado)
  select m.lead_id, m.phone, m.jid into v_lead, v_phone, v_jid
    from public.wa_messages m
   where m.owner = v_cfg.owner and m.direction = 'out' and m.lead_id is not null
     and (m.jid = p_jid or m.lid = p_jid or (nullif(p_phone, '') is not null and m.phone = p_phone))
   order by m.created_at desc limit 1;
  if v_lead is null then return json_build_object('matched', false); end if;

  insert into public.wa_messages (owner, lead_id, phone, jid, direction, body, wa_id)
  values (v_cfg.owner, v_lead, v_phone, p_jid, 'in', left(coalesce(p_body, ''), 4000), nullif(p_wa_id, ''))
  on conflict do nothing;
  get diagnostics v_ins = row_count;
  if v_ins = 0 then return json_build_object('matched', true, 'dup', true); end if;

  select count(*) into v_prev from public.wa_messages
   where owner = v_cfg.owner and lead_id = v_lead and direction = 'in';

  -- pediu pra sair? (só em mensagem curta, pra não confundir com conversa normal)
  if length(coalesce(p_body, '')) <= 140 then
    v_optout := p_body ~* '(^|[^[:alnum:]])(sair|parar|pare|remover|remova|descadastr[[:alpha:]]*|stop)([^[:alnum:]]|$)'
             or p_body ~* 'n[aã]o (tenho|temos) interesse|sem interesse|n[aã]o quero|n[aã]o me mande|n[aã]o mande mais|n[aã]o preciso|n[aã]o precisamos';
  end if;

  if v_optout then
    insert into public.wa_optout (owner, phone) values (v_cfg.owner, coalesce(v_phone, p_phone, p_jid)) on conflict do nothing;
    update public.crm_leads set stage = 'descartado' where id = v_lead and stage <> 'fechado';
  else
    update public.crm_leads set stage = 'conversa' where id = v_lead and stage in ('novo', 'diagnostico', 'abordado', 'followup');
  end if;

  -- o que fazer agora:
  --   1ª resposta  → 'pitch'  (o robô manda a sequência, uma vez só)
  --   resposta depois da sequência → 'notify' (você é avisado e assume, uma vez só)
  -- respostas em rajada logo depois da sequência começar não contam (40 s)
  if not v_optout then
    if v_cfg.pitch_on then
      insert into public.wa_messages (owner, lead_id, phone, jid, direction, step)
      values (v_cfg.owner, v_lead, v_phone, coalesce(v_jid, p_jid), 'out', 'pitch')
      on conflict do nothing;
      get diagnostics v_ins = row_count;
      if v_ins > 0 then v_action := 'pitch'; end if;
    end if;
    if v_action = 'none' and (not v_cfg.pitch_on or exists (
          select 1 from public.wa_messages where owner = v_cfg.owner and lead_id = v_lead
             and step = 'pitch' and created_at < now() - interval '40 seconds')) then
      insert into public.wa_messages (owner, lead_id, phone, jid, direction, step)
      values (v_cfg.owner, v_lead, v_phone, coalesce(v_jid, p_jid), 'out', 'notified')
      on conflict do nothing;
      get diagnostics v_ins = row_count;
      if v_ins > 0 then v_action := 'notify'; end if;
    end if;
  end if;

  select prospect->>'nome', prospect, stage, roidata_id into v_name, v_prospect, v_stage, v_roi from public.crm_leads where id = v_lead;
  select exists (select 1 from public.wa_messages where owner = v_cfg.owner and lead_id = v_lead and step = 'lbl') into v_labeled;

  return json_build_object(
    'matched', true, 'dup', false, 'lead_id', v_lead, 'nome', v_name, 'prospect', v_prospect,
    'stage', v_stage, 'roidata_id', v_roi,
    'first', v_prev = 1, 'optout', v_optout, 'labeled', v_labeled, 'action', v_action,
    'msg_pitch', v_cfg.msg_pitch, 'sender_name', v_cfg.sender_name,
    'notify_number', v_cfg.notify_number, 'phone', v_phone, 'jid', coalesce(v_jid, p_jid));
end $$;

-- 10) dados de um lead pra sincronizar etapa (quando o Claude/Codex muda a etapa pelo conector)
create or replace function public.wa_sync_info(p_key text, p_mcp_key text, p_ext_id text)
returns json language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_out json;
begin
  v_owner := public.wa_owner_run(p_key);
  if not exists (select 1 from public.mcp_keys where key = p_mcp_key and owner = v_owner and not revoked) then
    return null;   -- o conector é de outra pessoa: não mexe no seu RoiData/WhatsApp
  end if;
  select json_build_object(
           'lead_id', l.id, 'stage', l.stage, 'roidata_id', l.roidata_id,
           'jid', (select m.jid from public.wa_messages m where m.owner = v_owner and m.lead_id = l.id and m.jid is not null order by m.created_at desc limit 1),
           'phone', (select m.phone from public.wa_messages m where m.owner = v_owner and m.lead_id = l.id and m.phone is not null order by m.created_at desc limit 1))
    into v_out
    from public.crm_leads l where l.owner = v_owner and l.ext_id = p_ext_id;
  return v_out;
end $$;

-- permissões: só as funções (nunca as tabelas) ficam abertas pro servidor
revoke all on function public.wa_owner_run(text) from public, anon, authenticated;
revoke all on function public.wa_whoami(text) from public;
revoke all on function public.wa_plan(text) from public;
revoke all on function public.wa_log(text, jsonb) from public;
revoke all on function public.wa_run_note(text, text) from public;
revoke all on function public.wa_inbound(text, text, text, text, text) from public;
revoke all on function public.wa_sync_info(text, text, text) from public;
grant execute on function public.wa_whoami(text) to anon, authenticated;
grant execute on function public.wa_plan(text) to anon, authenticated;
grant execute on function public.wa_log(text, jsonb) to anon, authenticated;
grant execute on function public.wa_run_note(text, text) to anon, authenticated;
grant execute on function public.wa_inbound(text, text, text, text, text) to anon, authenticated;
grant execute on function public.wa_sync_info(text, text, text) to anon, authenticated;
