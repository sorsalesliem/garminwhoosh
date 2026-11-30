import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { corsHeaders, errorResponse, jsonResponse } from "../_shared/cors.ts";
import {
  patchFitFileForGarminVo2Max,
  resolveGarminDeviceName,
} from "../_shared/fit-patcher.ts";
import {
  type GarminStoredSecret,
  uploadFitToGarmin,
} from "../_shared/garmin.ts";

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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return errorResponse("Missing Authorization header", 401);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: authErr,
    } = await userClient.auth.getUser();
    if (authErr || !user) return errorResponse("Unauthorized", 401);

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const body = await req.json();

    const { data: profile, error: profErr } = await admin
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single();
    if (profErr || !profile) return errorResponse("User profile not found", 404);

    const deviceName = resolveGarminDeviceName(
      Number(profile.garmin_product_id),
      profile.garmin_device_key
    );

    // Determine raw FIT path (either new upload or retry existing activity)
    let activityId = String(body.activityId ?? "");
    let rawFitPath = String(body.storagePath ?? "");
    let title = String(body.title ?? "MyWhoosh Ride").trim() || "MyWhoosh Ride";
    const uploadToGarmin = Boolean(body.uploadToGarmin);

    if (body.action === "retry_garmin" && activityId) {
      const { data: existing, error: exErr } = await admin
        .from("activities")
        .select("*")
        .eq("id", activityId)
        .eq("user_id", user.id)
        .single();
      if (exErr || !existing) return errorResponse("Activity not found", 404);
      rawFitPath = existing.raw_fit_path;
      title = existing.title;
    } else {
      if (!rawFitPath.startsWith(`${user.id}/`)) {
        return errorResponse("Invalid storage path", 403);
      }
      activityId = crypto.randomUUID();
    }

    const { data: blob, error: dlErr } = await admin.storage
      .from("fit-files")
      .download(rawFitPath);
    if (dlErr || !blob) {
      return errorResponse(`Could not read FIT file from storage: ${dlErr?.message}`, 400);
    }

    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    const patchResult = patchFitFileForGarminVo2Max(rawBytes, {
      deviceName,
      productId: Number(profile.garmin_product_id),
      serialNumber: Number(profile.garmin_serial_number),
      softwareVersion: Number(profile.garmin_software_version),
      fixSessionAverages: Boolean(profile.fix_session_averages),
      stripTemperature: Boolean(profile.strip_temperature),
      setVirtualCycling: Boolean(profile.set_virtual_cycling),
    });

    const patchedFitPath = `${user.id}/patched/${activityId}.fit`;
    const { error: upErr } = await admin.storage
      .from("fit-files")
      .upload(patchedFitPath, patchResult.patchedBytes, {
        contentType: "application/octet-stream",
        upsert: true,
      });
    if (upErr) throw new Error(`Failed to store patched FIT file: ${upErr.message}`);

    let status: "patched" | "synced" | "duplicate" | "failed" = "patched";
    let garminUploadId: string | null = null;
    let errorMessage: string | null = null;
    let syncedAt: string | null = null;

    if (uploadToGarmin || body.action === "retry_garmin") {
      const { data: rawGarmin } = await admin.rpc("gw_get_secret", {
        p_user_id: user.id,
        p_provider: "garmin",
      });

      if (!rawGarmin) {
        errorMessage = "Garmin Connect is not connected. Patched FIT saved for download.";
      } else {
        try {
          const garminSecret = JSON.parse(rawGarmin as string) as GarminStoredSecret;
          const uploadOutcome = await uploadFitToGarmin(
            garminSecret,
            patchResult.patchedBytes,
            `${title.replace(/[^a-zA-Z0-9_-]/g, "_")}.fit`
          );

          if (uploadOutcome.refreshed) {
            const { data: garminConn } = await admin
              .from("connections")
              .select("id")
              .eq("user_id", user.id)
              .eq("provider", "garmin")
              .single();
            if (garminConn?.id) {
              await admin.rpc("gw_upsert_secret", {
                p_connection_id: garminConn.id,
                p_user_id: user.id,
                p_provider: "garmin",
                p_secret_json: JSON.stringify(uploadOutcome.updatedSecret),
              });
            }
          }

          status = uploadOutcome.result.status === "duplicate" ? "duplicate" : "synced";
          garminUploadId = uploadOutcome.result.uploadId ?? null;
          syncedAt = new Date().toISOString();
        } catch (err) {
          status = "failed";
          errorMessage = err instanceof Error ? err.message : String(err);
        }
      }
    }

    const rowPayload = {
      id: activityId,
      user_id: user.id,
      source: "manual_upload",
      title,
      started_at: patchResult.metrics.startedAt,
      duration_seconds: patchResult.metrics.durationSeconds,
      distance_meters: patchResult.metrics.distanceMeters,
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
      raw_fit_path: rawFitPath,
      patched_fit_path: patchedFitPath,
      patched_device_name: deviceName,
      patched_product_id: Number(profile.garmin_product_id),
      garmin_upload_id: garminUploadId,
      status,
      error_message: errorMessage,
      synced_at: syncedAt,
    };

    const { data: savedActivity, error: dbErr } = await admin
      .from("activities")
      .upsert(rowPayload, { onConflict: "id" })
      .select("*")
      .single();

    if (dbErr) throw new Error(dbErr.message);

    // Create a short-lived signed download URL for the patched FIT file
    const { data: signed } = await admin.storage
      .from("fit-files")
      .createSignedUrl(patchedFitPath, 300);

    return jsonResponse({
      activity: savedActivity,
      metrics: patchResult.metrics,
      warnings: patchResult.warnings,
      downloadUrl: signed?.signedUrl ?? null,
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : String(err), 400);
  }
});
