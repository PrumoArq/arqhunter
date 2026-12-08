-- ============================================================
-- skadi — Quadro de produção dos sites — rode no SQL Editor do Supabase
-- ------------------------------------------------------------
-- Guarda em que etapa está cada site-prévia (Construção → Ajustando →
-- Revisão com o cliente → No ar) e se ele foi arquivado.
-- Cada usuário só vê os próprios. Seguro rodar de novo.
-- ============================================================

create table if not exists public.site_board (
  owner      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  slug       text not null,                       -- pasta do site: /p/<slug>/
  stage      text not null default 'construcao',  -- construcao | ajustando | revisao | no_ar
  hidden     boolean not null default false,      -- arquivado (some do quadro)
  updated_at timestamptz not null default now(),
  primary key (owner, slug)
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists site_board_touch on public.site_board;
create trigger site_board_touch
  before update on public.site_board
  for each row execute function public.touch_updated_at();

alter table public.site_board enable row level security;
drop policy if exists "site_board_own" on public.site_board;
create policy "site_board_own" on public.site_board
  for all using (owner = auth.uid()) with check (owner = auth.uid());

grant select, insert, update, delete on public.site_board to authenticated;
