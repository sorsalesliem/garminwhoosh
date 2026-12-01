-- 1. Add personal watch sync token to profiles
alter table public.profiles
  add column if not exists watch_sync_token text;

update public.profiles
set watch_sync_token = 'gw_watch_' || encode(extensions.gen_random_bytes(20), 'hex')
where watch_sync_token is null;

alter table public.profiles
  alter column watch_sync_token set default ('gw_watch_' || encode(extensions.gen_random_bytes(20), 'hex'));

create unique index if not exists profiles_watch_sync_token_idx
  on public.profiles (watch_sync_token)
  where watch_sync_token is not null;

-- 2. Allow 'watch' as a sync_logs trigger_type
alter table public.sync_logs
  drop constraint if exists sync_logs_trigger_type_check;

alter table public.sync_logs
  add constraint sync_logs_trigger_type_check
  check (trigger_type in ('cron', 'manual', 'upload', 'webhook', 'watch'));
