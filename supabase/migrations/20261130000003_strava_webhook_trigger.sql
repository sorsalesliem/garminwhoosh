-- 1. Add Strava Athlete ID & subscription tracking to profiles
alter table public.profiles
  add column if not exists strava_athlete_id text,
  add column if not exists strava_subscription_id text;

create index if not exists profiles_strava_athlete_id_idx
  on public.profiles (strava_athlete_id)
  where strava_athlete_id is not null;

-- 2. Allow 'webhook' as a sync_logs trigger_type
alter table public.sync_logs
  drop constraint if exists sync_logs_trigger_type_check;

alter table public.sync_logs
  add constraint sync_logs_trigger_type_check
  check (trigger_type in ('cron', 'manual', 'upload', 'webhook'));

-- 3. Create Strava webhook verify token in Vault
do $$
declare
  v_exists boolean;
begin
  select exists(select 1 from vault.secrets where name = 'garminwhoosh_strava_verify_token') into v_exists;
  if not v_exists then
    perform vault.create_secret('gw_strava_' || encode(extensions.gen_random_bytes(16), 'hex'), 'garminwhoosh_strava_verify_token');
  end if;
end;
$$;

-- Helper for Edge Functions to read internal secrets (service_role only)
create or replace function public.gw_get_internal_secret(p_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden: service_role required';
  end if;

  if p_name not in ('garminwhoosh_cron_secret', 'garminwhoosh_strava_verify_token') then
    raise exception 'Invalid internal secret name';
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = p_name
  limit 1;

  return v_secret;
end;
$$;

revoke all on function public.gw_get_internal_secret(text) from public, anon, authenticated;
grant execute on function public.gw_get_internal_secret(text) to service_role;

-- 4. Disable the 15-minute pg_cron polling job (replaced by Strava instant webhook)
do $$
begin
  if exists (select 1 from cron.job where jobname = 'garminwhoosh-auto-sync') then
    perform cron.unschedule('garminwhoosh-auto-sync');
  end if;
end;
$$;
