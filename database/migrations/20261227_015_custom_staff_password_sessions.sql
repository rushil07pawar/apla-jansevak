begin;

create table public.staff_login_credentials (
  user_id uuid primary key
    references public.staff_profiles(user_id) on delete cascade,
  password_salt text not null
    check (password_salt ~ '^[0-9a-f]{32}$'),
  password_hash text not null
    check (password_hash ~ '^[0-9a-f]{128}$'),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create trigger staff_login_credentials_updated
before update on public.staff_login_credentials
for each row execute procedure public.set_updated_at();

create table public.staff_login_sessions (
  token_hash text primary key
    check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null
    references public.staff_profiles(user_id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null
);

create index staff_login_sessions_user_expiry_idx
  on public.staff_login_sessions (user_id, expires_at);

create or replace function public.create_staff_login_session(
  p_user_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_token_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at <= pg_catalog.now()
     or p_expires_at > pg_catalog.now() + interval '9 hours' then
    raise exception using errcode = '22023', message = 'Invalid staff login session';
  end if;

  delete from public.staff_login_sessions
  where expires_at <= pg_catalog.now();

  insert into public.staff_login_sessions (user_id, token_hash, expires_at)
  values (p_user_id, p_token_hash, p_expires_at);
end;
$$;

revoke all on function public.create_staff_login_session(uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.create_staff_login_session(uuid, text, timestamptz)
  to service_role;

alter table public.staff_login_credentials enable row level security;
alter table public.staff_login_sessions enable row level security;
revoke all on public.staff_login_credentials, public.staff_login_sessions
  from public, anon, authenticated;
grant all on public.staff_login_credentials, public.staff_login_sessions to service_role;

create or replace function public.set_staff_custom_password(
  p_actor uuid,
  p_staff_user_id uuid,
  p_password_salt text,
  p_password_hash text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_password_salt !~ '^[0-9a-f]{32}$'
     or p_password_hash !~ '^[0-9a-f]{128}$' then
    raise exception using errcode = '22023', message = 'Invalid custom password credential';
  end if;

  insert into public.staff_login_credentials (user_id, password_salt, password_hash)
  values (p_staff_user_id, p_password_salt, p_password_hash)
  on conflict (user_id) do update
  set password_salt = excluded.password_salt,
      password_hash = excluded.password_hash,
      updated_at = pg_catalog.now();

  perform public.set_staff_password_ready(p_actor, p_staff_user_id);

  delete from public.staff_login_sessions
  where user_id = p_staff_user_id;
end;
$$;

revoke all on function public.set_staff_custom_password(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.set_staff_custom_password(uuid, uuid, text, text)
  to service_role;

commit;
