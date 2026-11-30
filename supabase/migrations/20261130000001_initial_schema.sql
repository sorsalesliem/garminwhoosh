-- Enable required extensions
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Private schema for secrets and privileged internal functions (never exposed via PostgREST)
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

-- Updated_at trigger helper
create or replace function private.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. User profiles & Garmin FIT spoofing settings
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  auto_sync_enabled boolean not null default true,
  sync_interval_minutes integer not null default 15 check (sync_interval_minutes between 5 and 1440),
  garmin_device_key text not null default 'edge_1040',
  garmin_product_id integer not null default 3843,
  garmin_serial_number bigint not null default 3428910452,
  garmin_software_version numeric(6,2) not null default 24.19,
  fix_session_averages boolean not null default true,
  strip_temperature boolean not null default true,
  set_virtual_cycling boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can view own profile"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

create policy "Users can insert own profile"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- Auto-create profile on signup
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, ''), '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- 2. Provider connections (non-secret status & metadata)
create table public.connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('mywhoosh', 'garmin')),
  status text not null default 'disconnected' check (status in ('disconnected', 'connected', 'mfa_required', 'error')),
  account_label text,
  external_user_id text,
  mfa_pending boolean not null default false,
  last_sync_at timestamptz,
  last_error text,
  token_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

create index connections_user_id_idx on public.connections (user_id);
create index connections_provider_status_idx on public.connections (provider, status) where status = 'connected';

alter table public.connections enable row level security;

create policy "Users can view own connections"
  on public.connections for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can delete own connections"
  on public.connections for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create trigger connections_set_updated_at
  before update on public.connections
  for each row execute function private.set_updated_at();

-- 3. Encrypted Vault secret pointers (private schema only)
create table private.connection_secrets (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null unique references public.connections(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('mywhoosh', 'garmin')),
  vault_secret_id uuid not null,
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

alter table private.connection_secrets enable row level security;

-- Vault helper functions in private schema (service_role only)
create or replace function private.upsert_connection_secret(
  p_connection_id uuid,
  p_user_id uuid,
  p_provider text,
  p_secret_json text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_secret_id uuid;
  v_secret_id uuid;
  v_secret_name text;
begin
  v_secret_name := 'garminwhoosh_' || p_provider || '_' || p_user_id::text;

  select vault_secret_id into v_existing_secret_id
  from private.connection_secrets
  where user_id = p_user_id and provider = p_provider;

  if v_existing_secret_id is not null then
    perform vault.update_secret(v_existing_secret_id, p_secret_json, v_secret_name);
    update private.connection_secrets
    set connection_id = p_connection_id, updated_at = now()
    where user_id = p_user_id and provider = p_provider;
    return v_existing_secret_id;
  else
    select vault.create_secret(p_secret_json, v_secret_name) into v_secret_id;
    insert into private.connection_secrets (connection_id, user_id, provider, vault_secret_id)
    values (p_connection_id, p_user_id, p_provider, v_secret_id);
    return v_secret_id;
  end if;
end;
$$;

create or replace function private.get_connection_secret(
  p_user_id uuid,
  p_provider text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
  v_decrypted text;
begin
  select vault_secret_id into v_secret_id
  from private.connection_secrets
  where user_id = p_user_id and provider = p_provider;

  if v_secret_id is null then
    return null;
  end if;

  select decrypted_secret into v_decrypted
  from vault.decrypted_secrets
  where id = v_secret_id;

  return v_decrypted;
end;
$$;

create or replace function private.delete_connection_secret(
  p_user_id uuid,
  p_provider text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  select vault_secret_id into v_secret_id
  from private.connection_secrets
  where user_id = p_user_id and provider = p_provider;

  if v_secret_id is not null then
    delete from private.connection_secrets where user_id = p_user_id and provider = p_provider;
    delete from vault.secrets where id = v_secret_id;
  end if;
end;
$$;

revoke all on function private.upsert_connection_secret(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function private.get_connection_secret(uuid, text) from public, anon, authenticated;
revoke all on function private.delete_connection_secret(uuid, text) from public, anon, authenticated;
grant execute on function private.upsert_connection_secret(uuid, uuid, text, text) to service_role;
grant execute on function private.get_connection_secret(uuid, text) to service_role;
grant execute on function private.delete_connection_secret(uuid, text) to service_role;

-- 4. Synced & uploaded activities
create table public.activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null default 'mywhoosh_cloud' check (source in ('mywhoosh_cloud', 'manual_upload')),
  mywhoosh_activity_id text,
  title text not null,
  started_at timestamptz,
  duration_seconds integer,
  distance_meters numeric(12,2),
  avg_power_watts integer,
  max_power_watts integer,
  normalized_power_watts integer,
  avg_hr_bpm integer,
  max_hr_bpm integer,
  avg_cadence_rpm integer,
  elevation_gain_meters numeric(10,2),
  calories integer,
  vo2max_eligible boolean not null default false,
  vo2max_eligibility_notes text,
  raw_fit_path text,
  patched_fit_path text,
  patched_device_name text,
  patched_product_id integer,
  garmin_upload_id text,
  garmin_activity_id text,
  status text not null default 'pending' check (status in ('pending', 'patching', 'patched', 'uploading', 'synced', 'duplicate', 'failed')),
  error_message text,
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index activities_user_started_idx on public.activities (user_id, started_at desc nulls last);
create unique index activities_user_mywhoosh_id_idx on public.activities (user_id, mywhoosh_activity_id) where mywhoosh_activity_id is not null;

alter table public.activities enable row level security;

create policy "Users can view own activities"
  on public.activities for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert own activities"
  on public.activities for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update own activities"
  on public.activities for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete own activities"
  on public.activities for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create trigger activities_set_updated_at
  before update on public.activities
  for each row execute function private.set_updated_at();

-- 5. Sync execution logs
create table public.sync_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trigger_type text not null check (trigger_type in ('cron', 'manual', 'upload')),
  status text not null check (status in ('started', 'success', 'partial', 'failed')),
  activities_found integer not null default 0,
  activities_synced integer not null default 0,
  activities_skipped integer not null default 0,
  message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index sync_logs_user_started_idx on public.sync_logs (user_id, started_at desc);

alter table public.sync_logs enable row level security;

create policy "Users can view own sync logs"
  on public.sync_logs for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- 6. Private Storage bucket for raw & patched FIT files
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'fit-files',
  'fit-files',
  false,
  26214400,
  array['application/octet-stream', 'application/fit', 'application/vnd.ant.fit']
)
on conflict (id) do nothing;

create policy "Users can select own fit files"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'fit-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users can insert own fit files"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'fit-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users can update own fit files"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'fit-files' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'fit-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users can delete own fit files"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'fit-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
