export interface Profile {
  id: string;
  email: string | null;
  display_name: string | null;
  auto_sync_enabled: boolean;
  sync_interval_minutes: number;
  garmin_device_key: string;
  garmin_product_id: number;
  garmin_serial_number: number;
  garmin_software_version: number;
  fix_session_averages: boolean;
  strip_temperature: boolean;
  set_virtual_cycling: boolean;
  strava_athlete_id: string | null;
  strava_subscription_id: string | null;
  watch_sync_token: string | null;
  created_at: string;
  updated_at: string;
}

export interface Connection {
  id: string;
  user_id: string;
  provider: "mywhoosh" | "garmin";
  status: "disconnected" | "connected" | "mfa_required" | "error";
  account_label: string | null;
  external_user_id: string | null;
  mfa_pending: boolean;
  last_sync_at: string | null;
  last_error: string | null;
  token_expires_at: string | null;
  updated_at: string;
}

export interface Activity {
  id: string;
  user_id: string;
  source: "mywhoosh_cloud" | "manual_upload";
  mywhoosh_activity_id: string | null;
  title: string;
  started_at: string | null;
  duration_seconds: number | null;
  distance_meters: number | null;
  avg_power_watts: number | null;
  max_power_watts: number | null;
  normalized_power_watts: number | null;
  avg_hr_bpm: number | null;
  max_hr_bpm: number | null;
  avg_cadence_rpm: number | null;
  elevation_gain_meters: number | null;
  calories: number | null;
  vo2max_eligible: boolean;
  vo2max_eligibility_notes: string | null;
  raw_fit_path: string | null;
  patched_fit_path: string | null;
  patched_device_name: string | null;
  patched_product_id: number | null;
  garmin_upload_id: string | null;
  status: "pending" | "patching" | "patched" | "uploading" | "synced" | "duplicate" | "failed";
  error_message: string | null;
  synced_at: string | null;
  created_at: string;
}

export interface SyncLog {
  id: string;
  user_id: string;
  trigger_type: "cron" | "manual" | "upload" | "webhook" | "watch";
  status: "started" | "success" | "partial" | "failed";
  activities_found: number;
  activities_synced: number;
  activities_skipped: number;
  message: string | null;
  started_at: string;
  finished_at: string | null;
}
