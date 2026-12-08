-- ============================================================
-- skadi — Link de revisão do cliente — rode no SQL Editor do Supabase
-- ------------------------------------------------------------
-- O cliente abre um link (sem login), clica no site e deixa pedidos de
-- ajuste ("troca essa foto", "muda esse texto"), com foto anexada se quiser.
-- Você vê os pedidos no editor do skadi, numerados e por rodada.
--
-- Segurança: o cliente NÃO lê nem escreve nas tabelas direto. Ele só
-- consegue usar as funções abaixo, e só com o código (token) do link.
-- Seguro rodar de novo.
-- ============================================================

-- 1) um link de revisão por site (por usuário)
create table if not exists public.site_reviews (
  token      text primary key default replace(gen_random_uuid()::text, '-', ''),
  owner      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  slug       text not null,                -- pasta do site: arqhunter.vercel.app/p/<slug>/
  round      int  not null default 1,      -- rodada de ajustes atual
  created_at timestamptz not null default now(),
  unique (owner, slug)
);

-- 2) os pedidos do cliente
create table if not exists public.site_requests (
  id         uuid primary key default gen_random_uuid(),
  token      text not null references public.site_reviews (token) on delete cascade,
  round      int  not null default 1,
  n          int  not null,                -- número do pedido (#1, #2…)
  note       text not null,                -- o que o cliente pediu
  target     text,                         -- trecho do texto / foto que ele apontou
  path       text,                         -- caminho do elemento na página
  rx real, ry real, py real,               -- posição do alfinete
  image_url  text,                         -- foto que o cliente anexou
  status     text not null default 'aberto', -- aberto | feito
  created_at timestamptz not null default now()
);
create index if not exists site_requests_token_idx on public.site_requests (token, n);

-- 3) RLS: você só vê/edita os seus links e os pedidos deles
alter table public.site_reviews  enable row level security;
alter table public.site_requests enable row level security;

drop policy if exists "site_reviews_own" on public.site_reviews;
create policy "site_reviews_own" on public.site_reviews
  for all using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists "site_requests_own" on public.site_requests;
create policy "site_requests_own" on public.site_requests
  for all
  using (exists (select 1 from public.site_reviews r where r.token = site_requests.token and r.owner = auth.uid()))
  with check (exists (select 1 from public.site_reviews r where r.token = site_requests.token and r.owner = auth.uid()));

grant select, insert, update, delete on public.site_reviews  to authenticated;
grant select, insert, update, delete on public.site_requests to authenticated;

-- 4) funções que o cliente (sem login) pode chamar — só com o token certo
create or replace function public.review_token_ok(p_token text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.site_reviews where token = p_token);
$$;

create or replace function public.review_info(p_token text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('slug', slug, 'round', round)
  from public.site_reviews where token = p_token;
$$;

create or replace function public.review_list(p_token text)
returns setof public.site_requests language sql stable security definer set search_path = public as $$
  select * from public.site_requests where token = p_token order by n;
$$;

create or replace function public.review_submit(
  p_token text, p_note text, p_target text, p_path text,
  p_rx real, p_ry real, p_py real, p_image_url text
) returns public.site_requests
language plpgsql security definer set search_path = public as $$
declare
  v_round int;
  v_n     int;
  v_row   public.site_requests;
begin
  select round into v_round from public.site_reviews where token = p_token;
  if v_round is null then raise exception 'link inválido'; end if;
  if coalesce(length(trim(p_note)), 0) = 0 then raise exception 'pedido vazio'; end if;
  if (select count(*) from public.site_requests where token = p_token) >= 300 then
    raise exception 'limite de pedidos atingido';
  end if;
  select coalesce(max(n), 0) + 1 into v_n from public.site_requests where token = p_token;
  insert into public.site_requests (token, round, n, note, target, path, rx, ry, py, image_url)
  values (p_token, v_round, v_n, left(trim(p_note), 2000), left(p_target, 300), left(p_path, 600),
          p_rx, p_ry, p_py, left(p_image_url, 600))
  returning * into v_row;
  return v_row;
end $$;

-- o cliente pode apagar um pedido dele que ainda não foi feito
create or replace function public.review_delete(p_token text, p_id uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.site_requests where token = p_token and id = p_id and status = 'aberto';
$$;

revoke all on function public.review_token_ok(text) from public;
revoke all on function public.review_info(text) from public;
revoke all on function public.review_list(text) from public;
revoke all on function public.review_submit(text, text, text, text, real, real, real, text) from public;
revoke all on function public.review_delete(text, uuid) from public;
grant execute on function public.review_token_ok(text) to anon, authenticated;
grant execute on function public.review_info(text) to anon, authenticated;
grant execute on function public.review_list(text) to anon, authenticated;
grant execute on function public.review_submit(text, text, text, text, real, real, real, text) to anon, authenticated;
grant execute on function public.review_delete(text, uuid) to anon, authenticated;

-- 5) fotos que o cliente anexa (bucket público, até 5 MB, só imagem)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('revisao', 'revisao', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "revisao_upload_token" on storage.objects;
create policy "revisao_upload_token" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'revisao'
    and public.review_token_ok((storage.foldername(name))[1])
  );

drop policy if exists "revisao_read_public" on storage.objects;
create policy "revisao_read_public" on storage.objects
  for select to public
  using (bucket_id = 'revisao');
