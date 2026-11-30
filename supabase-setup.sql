-- =========================================================
-- Rette portfolio: run this in Supabase → SQL Editor.
-- Safe to run again at any time: it only adds what's missing
-- and never deletes your artworks, services or site text.
--
-- Anyone can VIEW. Only the admin email can add / edit /
-- reorder / delete. Change the email below (all occurrences)
-- if your editor login ever changes.
-- =========================================================

grant usage on schema public to anon, authenticated;

-- ---------------------------------------------------------
-- 1) Services (commission types)
-- ---------------------------------------------------------
create table if not exists public.services (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  group_label   text not null default '',
  status        text not null default 'open' check (status in ('open', 'waitlist', 'closed')),
  price         numeric(10, 2),
  price_prefix  text not null default 'from',
  currency      text not null default '$',
  includes      text[] not null default '{}',
  notes         text not null default '',
  no_revisions  boolean not null default false,
  position      int not null default 0,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------
-- 2) Artworks
-- ---------------------------------------------------------
create table if not exists public.artworks (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  year        int  check (year between 1900 and 2200),
  description text not null default '',
  category    text not null default 'oc' check (category in ('fanart', 'oc', 'commission')),
  image_path  text not null,
  position    int  not null default 0,
  created_at  timestamptz not null default now()
);
alter table public.artworks add column if not exists service_id       uuid references public.services (id) on delete set null;
alter table public.artworks add column if not exists service_position int not null default 0;
alter table public.artworks add column if not exists show_in_gallery  boolean not null default true;
alter table public.artworks add column if not exists client_type      text check (client_type in ('named', 'anonymous', 'private'));
alter table public.artworks add column if not exists client_name      text not null default '';
alter table public.artworks add column if not exists framing          text check (framing in ('headshot', 'halfbody', 'fullbody'));
alter table public.artworks add column if not exists has_background   boolean not null default false;

-- Sub-categories inside Commission / Fanart / OCs (e.g. "Minecraft OCs")
create table if not exists public.subcategories (
  id         uuid primary key default gen_random_uuid(),
  category   text not null check (category in ('fanart', 'oc', 'commission')),
  name       text not null,
  position   int  not null default 0,
  created_at timestamptz not null default now()
);
alter table public.subcategories add column if not exists hidden boolean not null default false;
alter table public.artworks add column if not exists subcategory_id uuid references public.subcategories (id) on delete set null;
create index if not exists artworks_position_idx on public.artworks (position);
create index if not exists artworks_service_idx  on public.artworks (service_id, service_position);

-- ---------------------------------------------------------
-- 3) Site text (home, rules, payment, contact, socials)
-- ---------------------------------------------------------
create table if not exists public.site_content (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------
-- 4) Permissions + row-level security for all three tables
-- ---------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['artworks', 'services', 'site_content', 'subcategories'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);

    execute format('drop policy if exists "Anyone can view" on public.%I', t);
    execute format('create policy "Anyone can view" on public.%I for select using (true)', t);

    execute format('drop policy if exists "Admin can add" on public.%I', t);
    execute format($p$create policy "Admin can add" on public.%I for insert to authenticated
                     with check ((auth.jwt() ->> 'email') = 'artofrette@gmail.com')$p$, t);

    execute format('drop policy if exists "Admin can edit" on public.%I', t);
    execute format($p$create policy "Admin can edit" on public.%I for update to authenticated
                     using ((auth.jwt() ->> 'email') = 'artofrette@gmail.com')
                     with check ((auth.jwt() ->> 'email') = 'artofrette@gmail.com')$p$, t);

    execute format('drop policy if exists "Admin can delete" on public.%I', t);
    execute format($p$create policy "Admin can delete" on public.%I for delete to authenticated
                     using ((auth.jwt() ->> 'email') = 'artofrette@gmail.com')$p$, t);
  end loop;
end $$;

-- clean up policy names from the first version of this file
drop policy if exists "Anyone can view artworks"  on public.artworks;
drop policy if exists "Admin can add artworks"    on public.artworks;
drop policy if exists "Admin can edit artworks"   on public.artworks;
drop policy if exists "Admin can delete artworks" on public.artworks;

-- ---------------------------------------------------------
-- 5) Save drag-and-drop order in one call. These run with the
--    caller's permissions, so the rules above still apply.
-- ---------------------------------------------------------
create or replace function public.reorder_artworks(ids uuid[])
returns void language sql security invoker set search_path = public as $$
  update public.artworks a set position = o.ord::int
    from unnest(ids) with ordinality as o(id, ord) where a.id = o.id;
$$;

create or replace function public.reorder_service_photos(ids uuid[])
returns void language sql security invoker set search_path = public as $$
  update public.artworks a set service_position = o.ord::int
    from unnest(ids) with ordinality as o(id, ord) where a.id = o.id;
$$;

create or replace function public.reorder_services(ids uuid[])
returns void language sql security invoker set search_path = public as $$
  update public.services s set position = o.ord::int
    from unnest(ids) with ordinality as o(id, ord) where s.id = o.id;
$$;

create or replace function public.reorder_subcategories(ids uuid[])
returns void language sql security invoker set search_path = public as $$
  update public.subcategories s set position = o.ord::int
    from unnest(ids) with ordinality as o(id, ord) where s.id = o.id;
$$;
revoke execute on function public.reorder_subcategories(uuid[]) from public, anon;
grant  execute on function public.reorder_subcategories(uuid[]) to authenticated;

revoke execute on function public.reorder_artworks(uuid[])       from public, anon;
revoke execute on function public.reorder_service_photos(uuid[]) from public, anon;
revoke execute on function public.reorder_services(uuid[])       from public, anon;
grant  execute on function public.reorder_artworks(uuid[])       to authenticated;
grant  execute on function public.reorder_service_photos(uuid[]) to authenticated;
grant  execute on function public.reorder_services(uuid[])       to authenticated;

-- ---------------------------------------------------------
-- 6) Public image bucket
-- ---------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('artworks', 'artworks', true)
on conflict (id) do update set public = true;

drop policy if exists "Anyone can view artwork files" on storage.objects;
create policy "Anyone can view artwork files" on storage.objects
  for select using (bucket_id = 'artworks');

drop policy if exists "Admin can upload artwork files" on storage.objects;
create policy "Admin can upload artwork files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'artworks' and (auth.jwt() ->> 'email') = 'artofrette@gmail.com');

drop policy if exists "Admin can update artwork files" on storage.objects;
create policy "Admin can update artwork files" on storage.objects
  for update to authenticated
  using (bucket_id = 'artworks' and (auth.jwt() ->> 'email') = 'artofrette@gmail.com');

drop policy if exists "Admin can delete artwork files" on storage.objects;
create policy "Admin can delete artwork files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'artworks' and (auth.jwt() ->> 'email') = 'artofrette@gmail.com');
