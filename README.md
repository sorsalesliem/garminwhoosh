# WhooshSync

Multi-user web application built on **Next.js** and **Supabase** that automatically syncs **MyWhoosh** cycling activities to **Garmin Connect** with properly patched Garmin FIT device metadata so Garmin calculates **Cycling VO2 Max**, **Training Load**, and **Training Status**.

## Architecture

- **Frontend**: Next.js 16 (App Router, Tailwind CSS, `@supabase/ssr`)
- **Database & Auth**: Supabase Postgres + Auth with Row-Level Security (`public.profiles`, `public.connections`, `public.activities`, `public.sync_logs`)
- **Secret Storage**: Encrypted provider credentials & Garmin OAuth1/OAuth2/MFA tokens stored in **Supabase Vault** via `service_role`-only RPCs (`private.connection_secrets`)
- **Storage**: Private `fit-files` bucket storing raw and patched `.fit` files scoped per user
- **Edge Functions**:
  - `connect-provider`: Links MyWhoosh and Garmin Connect (with full 2-step MFA support)
  - `sync-worker`: Polls MyWhoosh cloud, patches FIT files, and uploads to Garmin Connect (triggered manually, via Strava webhook, or from the Garmin watch app)
  - `process-upload`: Patches manually uploaded `.fit` files, computes VO2 Max eligibility, and optionally uploads to Garmin Connect

## How Cycling VO2 Max Patching Works

Garmin Connect ignores third-party FIT files for Firstbeat/Physio TrueUp metrics unless the FIT file identifies a supported Garmin device. `fit-patcher.ts` uses the official `@garmin/fitsdk` to:

1. Rewrite `file_id` (`manufacturer = 1`, configurable Garmin `product` ID such as Edge 1040 `3843` / Edge 840 `4062`, and `serialNumber`).
2. Update or inject `file_creator` and creator `device_info` messages while preserving sensor records.
3. Recompute missing `session` averages (Avg/Max Power, 30-second **Normalized Power**, Avg/Max HR, Cadence, Ascent, Calories) from `record` streams.
4. Strip bogus MyWhoosh indoor temperatures and set `sport = cycling`, `sub_sport = virtual_activity`.
5. Validate **VO2 Max eligibility** (duration, power stream coverage, and heart rate stream coverage).

> **Tip for Physio TrueUp**: In **Garmin Device & VO2 Max Settings**, match the Garmin device model and serial number of a real Garmin watch or Edge computer registered on your Garmin Connect account.

## Local Development

```bash
npm install
npm run test:fit   # Verify binary FIT patching & CRC integrity
npm run dev        # Start Next.js at http://localhost:3000
```

Environment variables in `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://psttxpqsfiycpwiiuajz.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>
```
