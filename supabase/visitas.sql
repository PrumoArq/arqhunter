-- ============================================================
-- skadi — quantas vezes o cliente abriu a prévia do site
-- Rode UMA vez no Supabase → SQL Editor → Run. Pode rodar de novo sem problema.
-- ============================================================

create table if not exists public.preview_views (
  id         bigserial primary key,
  owner      uuid not null references auth.users (id) on delete cascade,
  slug       text not null,                 -- /p/<slug>/
  visitor    text,                          -- impressão digital anônima (hash), sem IP
  ua         text,                          -- navegador (pra saber se foi no celular)
  created_at timestamptz not null default now()
);
create index if not exists preview_views_owner_slug on public.preview_views (owner, slug, created_at desc);
create index if not exists preview_views_slug_visitor on public.preview_views (slug, visitor, created_at desc);

alter table public.preview_views enable row level security;
drop policy if exists "preview_views_own" on public.preview_views;
create policy "preview_views_own" on public.preview_views for select using (owner = auth.uid());
grant select on public.preview_views to authenticated;   -- o skadi (logado) lê só as suas

-- chamada pelo /api/pv quando alguém abre a prévia
create or replace function public.preview_hit(p_slug text, p_visitor text, p_ua text)
returns void language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  if p_slug !~ '^[a-z0-9][a-z0-9-]{0,80}$' then return; end if;
  -- de quem é a prévia: do lead que tem esse link, ou do quadro Sites
  select owner into v_owner from public.crm_leads
   where prospect->>'previewUrl' ~ ('/p/' || p_slug || '/?(index\.html)?([?#].*)?$') limit 1;
  if v_owner is null then
    select owner into v_owner from public.site_board where slug = p_slug limit 1;
  end if;
  if v_owner is null then return; end if;
  -- a mesma pessoa dentro de 10 min = a mesma abertura
  if exists (select 1 from public.preview_views
              where slug = p_slug and visitor = p_visitor and created_at > now() - interval '10 minutes') then
    return;
  end if;
  -- trava contra abuso
  if (select count(*) from public.preview_views where slug = p_slug and created_at > now() - interval '1 day') >= 300 then
    return;
  end if;
  insert into public.preview_views (owner, slug, visitor, ua)
  values (v_owner, p_slug, left(p_visitor, 40), left(p_ua, 200));
end $$;

revoke all on function public.preview_hit(text, text, text) from public;
grant execute on function public.preview_hit(text, text, text) to anon, authenticated;
