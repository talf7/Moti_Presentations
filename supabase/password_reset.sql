-- =====================================================================
--  "Forgot password" add-on. Safe to run more than once.
--  (Already included in setup.sql for new installs.)
-- =====================================================================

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
