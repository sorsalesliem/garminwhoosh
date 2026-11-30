-- Service-role-only Vault secret helpers for Edge Functions
create or replace function public.gw_upsert_secret(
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
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden: service_role required';
  end if;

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

create or replace function public.gw_get_secret(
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
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden: service_role required';
  end if;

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

create or replace function public.gw_clear_secret(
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
  v_secret_name text;
begin
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden: service_role required';
  end if;

  v_secret_name := 'garminwhoosh_' || p_provider || '_' || p_user_id::text;

  select vault_secret_id into v_secret_id
  from private.connection_secrets
  where user_id = p_user_id and provider = p_provider;

  if v_secret_id is not null then
    perform vault.update_secret(v_secret_id, '{}', v_secret_name);
  end if;
end;
$$;

revoke all on function public.gw_upsert_secret(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.gw_get_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.gw_clear_secret(uuid, text) from public, anon, authenticated;
grant execute on function public.gw_upsert_secret(uuid, uuid, text, text) to service_role;
grant execute on function public.gw_get_secret(uuid, text) to service_role;
grant execute on function public.gw_clear_secret(uuid, text) to service_role;

-- Create a random internal cron secret in Vault for pg_cron -> Edge Function calls
do $$
declare
  v_exists boolean;
begin
  select exists(select 1 from vault.secrets where name = 'garminwhoosh_cron_secret') into v_exists;
  if not v_exists then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'garminwhoosh_cron_secret');
  end if;
end;
$$;

-- Helper for Edge Function to verify cron secret
create or replace function public.gw_verify_cron_secret(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expected text;
begin
  if current_user not in ('postgres', 'service_role')
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Forbidden: service_role required';
  end if;

  select decrypted_secret into v_expected
  from vault.decrypted_secrets
  where name = 'garminwhoosh_cron_secret'
  limit 1;

  return v_expected is not null and p_token is not null and v_expected = p_token;
end;
$$;

revoke all on function public.gw_verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.gw_verify_cron_secret(text) to service_role;

-- Scheduled pg_cron job every 15 minutes invoking the sync-worker Edge Function
select cron.schedule(
  'garminwhoosh-auto-sync',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://psttxpqsfiycpwiiuajz.supabase.co/functions/v1/sync-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'garminwhoosh_cron_secret' limit 1)
    ),
    body := jsonb_build_object('trigger', 'cron')
  );
  $$
);
