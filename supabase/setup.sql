-- =====================================================================
--  Moti Presentations – Supabase setup
--  Paste this whole file into Supabase → SQL Editor → Run.
--  Safe to run again (idempotent). At the end it shows your SETUP CODE.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  username      text unique not null,
  full_name     text not null,
  email         text,
  phone         text,
  user_note     text,
  admin_note    text,
  role          text not null default 'viewer' check (role in ('admin','viewer')),
  status        text not null default 'pending' check (status in ('pending','approved','rejected','blocked')),
  created_at    timestamptz not null default now(),
  approved_at   timestamptz,
  last_login_at timestamptz
);

create table if not exists public.presentations (
  id            bigint generated always as identity primary key,
  title         text not null,
  description   text,
  storage_path  text not null unique,
  original_name text,
  size          bigint,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists public.grants (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  presentation_id bigint not null references public.presentations(id) on delete cascade,
  expires_at      timestamptz,              -- null = unlimited
  created_at      timestamptz not null default now(),
  unique (user_id, presentation_id)
);

create table if not exists public.views (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  presentation_id bigint not null references public.presentations(id) on delete cascade,
  viewed_at       timestamptz not null default now()
);
create index if not exists views_user_idx on public.views(user_id, presentation_id);

create table if not exists public.settings (
  key   text primary key,
  value text
);

insert into public.settings(key, value) values
  ('invite_code',       encode(extensions.gen_random_bytes(8), 'hex')),
  ('admin_code',        encode(extensions.gen_random_bytes(16), 'hex')),
  ('setup_code',        encode(extensions.gen_random_bytes(5), 'hex')),
  ('registration_open', '1'),
  ('single_session',    '1'),
  ('site_title',        'מצגות')
on conflict (key) do nothing;

-- ---------- helper functions ----------
create or replace function public.setting(p_key text) returns text
language sql stable security definer set search_path = public as $$
  select value from settings where key = p_key
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and status = 'approved')
$$;

-- With "one device per user" on, only the most recent login session is valid.
create or replace function public.session_ok() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce(setting('single_session'), '1') <> '1'
      or exists (select 1 from auth.sessions where id = nullif(auth.jwt() ->> 'session_id', '')::uuid)
$$;

create or replace function public.has_access(p_presentation bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from grants g join profiles p on p.id = g.user_id
    where g.user_id = auth.uid() and g.presentation_id = p_presentation
      and p.status = 'approved'
      and (g.expires_at is null or g.expires_at > now())
  ) and session_ok()
$$;

-- ---------- new sign-ups ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m        jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role   text := 'viewer';
  v_status text := 'pending';
begin
  if m ? 'setup_code' then
    -- first admin account
    if exists (select 1 from profiles where role = 'admin') or m->>'setup_code' is distinct from setting('setup_code') then
      raise exception 'invalid setup code';
    end if;
    v_role := 'admin'; v_status := 'approved';
  elsif m ? 'admin_code' then
    -- user created manually by the admin
    if m->>'admin_code' is distinct from setting('admin_code') then raise exception 'invalid admin code'; end if;
    v_status := 'approved';
  else
    -- self registration through the invite link
    if setting('registration_open') <> '1' or m->>'invite' is distinct from setting('invite_code') then
      raise exception 'invalid invite';
    end if;
  end if;

  insert into profiles (id, username, full_name, email, phone, user_note, role, status, approved_at)
  values (
    new.id,
    lower(trim(m->>'username')),
    left(coalesce(nullif(trim(m->>'full_name'), ''), m->>'username'), 100),
    left(nullif(trim(m->>'contact_email'), ''), 120),
    left(nullif(trim(m->>'phone'), ''), 30),
    left(nullif(trim(m->>'note'), ''), 1000),
    v_role, v_status,
    case when v_status = 'approved' then now() end
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- RPCs for the site ----------
-- Public: site title, whether an invite / setup code is valid
create or replace function public.public_info(p_invite text default null, p_setup text default null) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'site_title',   setting('site_title'),
    'invite_valid', p_invite is not null and setting('registration_open') = '1' and p_invite = setting('invite_code'),
    'setup_needed', not exists (select 1 from profiles where role = 'admin'),
    'setup_valid',  p_setup is not null and p_setup = setting('setup_code') and not exists (select 1 from profiles where role = 'admin')
  )
$$;

create or replace function public.username_available(p_username text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from profiles where username = lower(trim(p_username)))
$$;


create or replace function public.session_check() returns boolean
language sql stable security definer set search_path = public as $$
  select session_ok()
$$;

create or replace function public.log_view(p_presentation bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if has_access(p_presentation) then
    insert into views (user_id, presentation_id) values (auth.uid(), p_presentation);
  end if;
end $$;

-- Admin-only RPCs

create or replace function public.admin_logout_user(p_user uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  delete from auth.sessions where user_id = p_user;
end $$;

create or replace function public.admin_delete_user(p_user uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if p_user = auth.uid() then raise exception 'cannot delete yourself'; end if;
  delete from auth.users where id = p_user;
end $$;

create or replace function public.admin_set_status(p_user uuid, p_status text) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  update profiles set status = p_status,
         approved_at = case when p_status = 'approved' then coalesce(approved_at, now()) else approved_at end
   where id = p_user and role <> 'admin';
  if p_status <> 'approved' then delete from auth.sessions where user_id = p_user; end if;
end $$;

create or replace function public.admin_view_stats() returns table (user_id uuid, presentation_id bigint, view_count bigint, last_view timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  return query select v.user_id, v.presentation_id, count(*), max(v.viewed_at) from views v group by 1, 2;
end $$;

create or replace function public.admin_regenerate_invite() returns text
language plpgsql security definer set search_path = public as $$
declare c text := encode(extensions.gen_random_bytes(8), 'hex');
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  update settings set value = c where key = 'invite_code';
  return c;
end $$;

-- ---------- row level security ----------
alter table public.profiles      enable row level security;
alter table public.presentations enable row level security;
alter table public.grants        enable row level security;
alter table public.views         enable row level security;
alter table public.settings      enable row level security;

drop policy if exists profiles_select on public.profiles;
drop policy if exists profiles_admin  on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (id = auth.uid() or is_admin());
create policy profiles_admin  on public.profiles for update to authenticated using (is_admin()) with check (is_admin());

drop policy if exists pres_select on public.presentations;
drop policy if exists pres_admin  on public.presentations;
create policy pres_select on public.presentations for select to authenticated
  using (is_admin() or exists (select 1 from grants g where g.presentation_id = presentations.id and g.user_id = auth.uid()));
create policy pres_admin on public.presentations for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists grants_select on public.grants;
drop policy if exists grants_admin  on public.grants;
create policy grants_select on public.grants for select to authenticated using (user_id = auth.uid() or is_admin());
create policy grants_admin  on public.grants for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists views_admin on public.views;
create policy views_admin on public.views for select to authenticated using (is_admin());

drop policy if exists settings_admin on public.settings;
create policy settings_admin on public.settings for all to authenticated using (is_admin()) with check (is_admin());

-- lock down function execution
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.handle_new_user()           to supabase_auth_admin;
grant execute on function public.public_info(text, text)      to anon, authenticated;
grant execute on function public.username_available(text)     to anon, authenticated;
grant execute on function public.session_check()               to authenticated;
grant execute on function public.log_view(bigint)              to authenticated;
grant execute on function public.is_admin()                    to authenticated;
grant execute on function public.has_access(bigint)            to authenticated;
grant execute on function public.session_ok()                  to authenticated;
grant execute on function public.admin_logout_user(uuid)       to authenticated;
grant execute on function public.admin_delete_user(uuid)       to authenticated;
grant execute on function public.admin_set_status(uuid, text)  to authenticated;
grant execute on function public.admin_view_stats()            to authenticated;
grant execute on function public.admin_regenerate_invite()     to authenticated;

-- ---------- forgot password

alter table public.profiles add column if not exists reset_requested_at timestamptz;
alter table public.profiles add column if not exists reset_note text;

insert into public.settings(key, value) values
  ('recovery_code', encode(extensions.gen_random_bytes(12), 'hex'))
on conflict (key) do nothing;

-- Viewer asks the admin for a new password. Always answers the same way,
-- so it cannot be used to find out which usernames exist.
create or replace function public.request_password_reset(p_username text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  update profiles
     set reset_requested_at = now(),
         reset_note = left(nullif(trim(p_note), ''), 500)
   where username = lower(trim(p_username))
     and role <> 'admin'
     and (reset_requested_at is null or reset_requested_at < now() - interval '10 minutes');
end $$;

-- Admin who forgot the password: username + recovery code (from Settings).
-- On success the code is replaced; the new code is returned once.
create or replace function public.admin_recover(p_username text, p_code text, p_password text) returns text
language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_id uuid; v_new text := encode(extensions.gen_random_bytes(12), 'hex');
begin
  if coalesce(length(p_password), 0) < 8 then raise exception 'password too short'; end if;
  select id into v_id from profiles
   where username = lower(trim(p_username)) and role = 'admin' and status = 'approved';
  if v_id is null or p_code is null or lower(trim(p_code)) is distinct from setting('recovery_code') then
    perform pg_sleep(1);
    raise exception 'invalid recovery code';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = v_id;
  delete from auth.sessions where user_id = v_id;
  update settings set value = v_new where key = 'recovery_code';
  return v_new;
end $$;

create or replace function public.admin_regenerate_recovery() returns text
language plpgsql security definer set search_path = public as $$
declare c text := encode(extensions.gen_random_bytes(12), 'hex');
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  update settings set value = c where key = 'recovery_code';
  return c;
end $$;

-- setting a new password (by the admin) or logging in clears an open request
create or replace function public.admin_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if length(p_password) < 6 then raise exception 'password too short'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = p_user;
  delete from auth.sessions where user_id = p_user;
  update profiles set reset_requested_at = null, reset_note = null where id = p_user;
end $$;

create or replace function public.on_login() returns json
language plpgsql security definer set search_path = public, auth as $$
declare v_sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid; r profiles;
begin
  update profiles set last_login_at = now(), reset_requested_at = null, reset_note = null where id = auth.uid() returning * into r;
  if r.status = 'approved' and r.role <> 'admin' and coalesce(setting('single_session'), '1') = '1' and v_sid is not null then
    begin
      delete from auth.sessions where user_id = auth.uid() and id <> v_sid;
    exception when others then null;
    end;
  end if;
  return json_build_object('role', r.role, 'status', r.status, 'full_name', r.full_name, 'username', r.username);
end $$;

revoke execute on function public.request_password_reset(text, text) from public;
revoke execute on function public.admin_recover(text, text, text) from public;
revoke execute on function public.admin_regenerate_recovery() from public, anon;
grant execute on function public.request_password_reset(text, text) to anon, authenticated;
grant execute on function public.admin_recover(text, text, text)    to anon, authenticated;
grant execute on function public.admin_regenerate_recovery()         to authenticated;
grant execute on function public.admin_set_password(uuid, text)      to authenticated;
grant execute on function public.on_login()                           to authenticated;

-- ---------- storage for the PDF files (private bucket) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('presentations', 'presentations', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists pres_files_read  on storage.objects;
drop policy if exists pres_files_admin on storage.objects;
create policy pres_files_read on storage.objects for select to authenticated
  using (bucket_id = 'presentations' and (
    public.is_admin()
    or exists (select 1 from public.presentations p where p.storage_path = storage.objects.name and public.has_access(p.id))
  ));
create policy pres_files_admin on storage.objects for all to authenticated
  using (bucket_id = 'presentations' and public.is_admin())
  with check (bucket_id = 'presentations' and public.is_admin());

-- ---------- done: show the one-time setup code ----------
select 'SETUP CODE (use it once to create your admin account):' as info, value as setup_code
from public.settings where key = 'setup_code';
