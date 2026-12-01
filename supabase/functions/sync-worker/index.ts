import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { corsHeaders, errorResponse, jsonResponse } from "../_shared/cors.ts";
import {
  patchFitFileForGarminVo2Max,
  resolveGarminDeviceName,
} from "../_shared/fit-patcher.ts";
import {
  downloadMyWhooshFit,
  ensureMyWhooshSession,
  listMyWhooshActivities,
  loginMyWhoosh,
  MyWhooshAuthError,
  type MyWhooshSecret,
} from "../_shared/mywhoosh.ts";
import {
  type GarminStoredSecret,
  uploadFitToGarmin,
} from "../_shared/garmin.ts";

interface ProfileRow {
  id: string;
  garmin_device_key: string;
  garmin_product_id: number;
  garmin_serial_number: number;
  garmin_software_version: number;
  fix_session_averages: boolean;
  strip_temperature: boolean;
  set_virtual_cycling: boolean;
}

const DEVICE_NAMES: Record<string, string> = {
  edge_1040: "Garmin Edge 1040",
  edge_840: "Garmin Edge 840",
  edge_540: "Garmin Edge 540",
  edge_1050: "Garmin Edge 1050",
  edge_830: "Garmin Edge 830",
  edge_530: "Garmin Edge 530",
  forerunner_965: "Garmin Forerunner 965",
  fenix_7: "Garmin Fenix 7",
};

async function syncUserActivities(
  admin: ReturnType<typeof createClient>,
  userId: string,
  triggerType: "cron" | "manual" | "webhook" | "watch"
) {
  const { data: logRow } = await admin
    .from("sync_logs")
    .insert({
      user_id: userId,
      trigger_type: triggerType,
      status: "started",
    })
    .select("id")
    .single();

  const logId = logRow?.id as string | undefined;

  let found = 0;
  let synced = 0;
  let skipped = 0;

  try {
    const [{ data: profile }, { data: rawMw }, { data: rawGarmin }] = await Promise.all([
      admin.from("profiles").select("*").eq("id", userId).single(),
      admin.rpc("gw_get_secret", { p_user_id: userId, p_provider: "mywhoosh" }),
      admin.rpc("gw_get_secret", { p_user_id: userId, p_provider: "garmin" }),
    ]);

    if (!profile) throw new Error("User profile not found.");
    if (!rawMw) throw new Error("MyWhoosh account is not connected.");
    if (!rawGarmin) throw new Error("Garmin Connect account is not connected.");

    const p = profile as unknown as ProfileRow;
    let mwSecret = JSON.parse(rawMw as string) as MyWhooshSecret;
    let garminSecret = JSON.parse(rawGarmin as string) as GarminStoredSecret;

    // 1. Reuse cached MyWhoosh token first; only re-login if service14 returns 401/403
    const { secret: initialMw, refreshed: initialRefreshed } = await ensureMyWhooshSession(mwSecret);
    mwSecret = initialMw;
    const { data: mwConn } = await admin
      .from("connections")
      .select("id")
      .eq("user_id", userId)
      .eq("provider", "mywhoosh")
      .single();

    if (initialRefreshed && mwConn?.id) {
      await admin.rpc("gw_upsert_secret", {
        p_connection_id: mwConn.id,
        p_user_id: userId,
        p_provider: "mywhoosh",
        p_secret_json: JSON.stringify(mwSecret),
      });
    }

    let remoteActivities;
    try {
      remoteActivities = await listMyWhooshActivities(mwSecret, 15);
    } catch (err) {
      if (err instanceof MyWhooshAuthError) {
        mwSecret = await loginMyWhoosh(mwSecret.email, mwSecret.password, mwSecret.deviceId);
        if (mwConn?.id) {
          await admin.rpc("gw_upsert_secret", {
            p_connection_id: mwConn.id,
            p_user_id: userId,
            p_provider: "mywhoosh",
            p_secret_json: JSON.stringify(mwSecret),
          });
        }
        remoteActivities = await listMyWhooshActivities(mwSecret, 15);
      } else {
        throw err;
      }
    }
    found = remoteActivities.length;

    const { data: existingRows } = await admin
      .from("activities")
      .select("id, mywhoosh_activity_id, status")
      .eq("user_id", userId)
      .not("mywhoosh_activity_id", "is", null);

    const existingByMwId = new Map<string, { id: string; status: string }>();
    for (const r of (existingRows ?? []) as Array<{
      id: string;
      mywhoosh_activity_id: string;
      status: string;
    }>) {
      // Prefer keeping a synced/duplicate record if multiple exist
      const prev = existingByMwId.get(r.mywhoosh_activity_id);
      if (!prev || prev.status === "failed") {
        existingByMwId.set(r.mywhoosh_activity_id, { id: r.id, status: r.status });
      }
    }

    const deviceName = resolveGarminDeviceName(
      Number(p.garmin_product_id),
      p.garmin_device_key
    );
    const { data: garminConn } = await admin
      .from("connections")
      .select("id")
      .eq("user_id", userId)
      .eq("provider", "garmin")
      .single();

    for (const remote of remoteActivities) {
      const existing = existingByMwId.get(remote.id);
      if (existing && existing.status !== "failed") {
        skipped++;
        continue;
      }

      const activityId = existing?.id ?? crypto.randomUUID();
      const rawPath = `${userId}/raw/${activityId}.fit`;
      const patchedPath = `${userId}/patched/${activityId}.fit`;

      try {
        const rawBytes = await downloadMyWhooshFit(mwSecret, remote);
        await admin.storage.from("fit-files").upload(rawPath, rawBytes, {
          contentType: "application/octet-stream",
          upsert: true,
        });

        const patchResult = patchFitFileForGarminVo2Max(rawBytes, {
          deviceName,
          productId: Number(p.garmin_product_id),
          serialNumber: Number(p.garmin_serial_number),
          softwareVersion: Number(p.garmin_software_version),
          fixSessionAverages: Boolean(p.fix_session_averages),
          stripTemperature: Boolean(p.strip_temperature),
          setVirtualCycling: Boolean(p.set_virtual_cycling),
        });

        await admin.storage.from("fit-files").upload(patchedPath, patchResult.patchedBytes, {
          contentType: "application/octet-stream",
          upsert: true,
        });

        const uploadOutcome = await uploadFitToGarmin(
          garminSecret,
          patchResult.patchedBytes,
          `${remote.title.replace(/[^a-zA-Z0-9_-]/g, "_")}.fit`
        );

        if (uploadOutcome.refreshed && garminConn?.id) {
          garminSecret = uploadOutcome.updatedSecret;
          await admin.rpc("gw_upsert_secret", {
            p_connection_id: garminConn.id,
            p_user_id: userId,
            p_provider: "garmin",
            p_secret_json: JSON.stringify(garminSecret),
          });
        }

        const finalStatus =
          uploadOutcome.result.status === "duplicate" ? "duplicate" : "synced";

        const activityPayload = {
          id: activityId,
          user_id: userId,
          source: "mywhoosh_cloud",
          mywhoosh_activity_id: remote.id,
          title: remote.title,
          started_at: patchResult.metrics.startedAt ?? remote.startedAt,
          duration_seconds: patchResult.metrics.durationSeconds ?? remote.durationSeconds,
          distance_meters: patchResult.metrics.distanceMeters ?? remote.distanceMeters,
          avg_power_watts: patchResult.metrics.avgPowerWatts,
          max_power_watts: patchResult.metrics.maxPowerWatts,
          normalized_power_watts: patchResult.metrics.normalizedPowerWatts,
          avg_hr_bpm: patchResult.metrics.avgHrBpm,
          max_hr_bpm: patchResult.metrics.maxHrBpm,
          avg_cadence_rpm: patchResult.metrics.avgCadenceRpm,
          elevation_gain_meters: patchResult.metrics.elevationGainMeters,
          calories: patchResult.metrics.calories,
          vo2max_eligible: patchResult.metrics.vo2maxEligible,
          vo2max_eligibility_notes: patchResult.metrics.vo2maxEligibilityNotes,
          raw_fit_path: rawPath,
          patched_fit_path: patchedPath,
          patched_device_name: deviceName,
          patched_product_id: Number(p.garmin_product_id),
          garmin_upload_id: uploadOutcome.result.uploadId ?? null,
          status: finalStatus,
          error_message: null,
          synced_at: new Date().toISOString(),
        };

        if (existing) {
          await admin.from("activities").update(activityPayload).eq("id", activityId);
        } else {
          await admin.from("activities").insert(activityPayload);
        }

        synced++;
      } catch (actErr) {
        const failPayload = {
          id: activityId,
          user_id: userId,
          source: "mywhoosh_cloud",
          mywhoosh_activity_id: remote.id,
          title: remote.title,
          started_at: remote.startedAt,
          duration_seconds: remote.durationSeconds,
          distance_meters: remote.distanceMeters,
          raw_fit_path: rawPath,
          status: "failed",
          error_message: actErr instanceof Error ? actErr.message : String(actErr),
        };
        if (existing) {
          await admin.from("activities").update(failPayload).eq("id", activityId);
        } else {
          await admin.from("activities").insert(failPayload);
        }
      }
    }

    const nowIso = new Date().toISOString();
    await admin
      .from("connections")
      .update({ last_sync_at: nowIso, last_error: null })
      .eq("user_id", userId)
      .in("provider", ["mywhoosh", "garmin"]);

    if (logId) {
      await admin
        .from("sync_logs")
        .update({
          status: "success",
          activities_found: found,
          activities_synced: synced,
          activities_skipped: skipped,
          message: `Synced ${synced} new ride(s), skipped ${skipped} existing.`,
          finished_at: nowIso,
        })
        .eq("id", logId);
    }

    return { userId, status: "success", found, synced, skipped };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (logId) {
      await admin
        .from("sync_logs")
        .update({
          status: "failed",
          activities_found: found,
          activities_synced: synced,
          activities_skipped: skipped,
          message,
          finished_at: new Date().toISOString(),
        })
        .eq("id", logId);
    }
    return { userId, status: "failed", error: message, found, synced, skipped };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Garmin Connect IQ Watch trigger via personal x-watch-token header
    const watchToken = req.headers.get("x-watch-token")?.trim();
    if (watchToken) {
      const { data: watchProfile, error: wpErr } = await admin
        .from("profiles")
        .select("id")
        .eq("watch_sync_token", watchToken)
        .single();

      if (wpErr || !watchProfile) {
        return errorResponse("Invalid watch sync token", 401);
      }

      const result = await syncUserActivities(admin, watchProfile.id, "watch");
      return jsonResponse(
        {
          status: result.status,
          synced: result.synced,
          skipped: result.skipped,
          found: result.found,
          message:
            result.status === "failed"
              ? result.error ?? "Sync failed"
              : result.synced > 0
              ? `Synced ${result.synced} new ride(s)!`
              : "Up to date (0 new)",
        },
        result.status === "failed" ? 400 : 200
      );
    }

    const cronHeader = req.headers.get("x-cron-secret");
    if (cronHeader) {
      const { data: validCron } = await admin.rpc("gw_verify_cron_secret", {
        p_token: cronHeader,
      });
      if (!validCron) {
        return errorResponse("Invalid cron secret", 401);
      }

      let body: { trigger?: string; userId?: string } = {};
      try {
        body = await req.json();
      } catch {
        // empty body
      }

      // Single-user instant webhook dispatch (e.g. Strava activity.create)
      if (body.trigger === "webhook" && body.userId) {
        const result = await syncUserActivities(admin, body.userId, "webhook");
        return jsonResponse({ trigger: "webhook", result });
      }

      // Batch cron fallback
      const { data: profiles } = await admin
        .from("profiles")
        .select("id")
        .eq("auto_sync_enabled", true);

      const { data: connectedRows } = await admin
        .from("connections")
        .select("user_id, provider")
        .eq("status", "connected");

      const providerMap = new Map<string, Set<string>>();
      for (const row of connectedRows ?? []) {
        if (!providerMap.has(row.user_id)) providerMap.set(row.user_id, new Set());
        providerMap.get(row.user_id)!.add(row.provider);
      }

      const results = [];
      for (const prof of profiles ?? []) {
        const set = providerMap.get(prof.id);
        if (set?.has("mywhoosh") && set?.has("garmin")) {
          results.push(await syncUserActivities(admin, prof.id, "cron"));
        }
      }

      return jsonResponse({ trigger: "cron", processedUsers: results.length, results });
    }

    // Manual trigger by authenticated user
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return errorResponse("Missing Authorization header", 401);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: authErr,
    } = await userClient.auth.getUser();
    if (authErr || !user) {
      return errorResponse("Unauthorized", 401);
    }

    const result = await syncUserActivities(admin, user.id, "manual");
    return jsonResponse(result, result.status === "failed" ? 400 : 200);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : String(err), 500);
  }
});
