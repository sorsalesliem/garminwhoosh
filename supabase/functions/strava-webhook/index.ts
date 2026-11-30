import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { corsHeaders, errorResponse, jsonResponse } from "../_shared/cors.ts";

declare const EdgeRuntime: {
  waitUntil: (promise: Promise<unknown>) => void;
};

const CALLBACK_URL =
  "https://psttxpqsfiycpwiiuajz.supabase.co/functions/v1/strava-webhook";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceRoleKey);

  // 1. Strava Webhook Verification Challenge (GET)
  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode");
    const verifyToken = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");

    if (mode !== "subscribe" || !challenge || !verifyToken) {
      return errorResponse("Invalid Strava verification parameters", 400);
    }

    const { data: expectedToken, error } = await admin.rpc("gw_get_internal_secret", {
      p_name: "garminwhoosh_strava_verify_token",
    });

    if (error || !expectedToken || verifyToken !== expectedToken) {
      return errorResponse("Invalid verify_token", 403);
    }

    return jsonResponse({ "hub.challenge": challenge }, 200);
  }

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  try {
    const body = await req.json();

    // 2. Authenticated Dashboard Action: Register / Inspect Strava Subscription
    if (body?.action === "register_subscription") {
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

      const clientId = String(body.clientId ?? "").trim();
      const clientSecret = String(body.clientSecret ?? "").trim();
      if (!clientId || !clientSecret) {
        return errorResponse("Strava Client ID and Client Secret are required.", 400);
      }

      const { data: verifyToken, error: tokErr } = await admin.rpc(
        "gw_get_internal_secret",
        { p_name: "garminwhoosh_strava_verify_token" }
      );
      if (tokErr || !verifyToken) {
        throw new Error("Could not load Strava verify token from Vault.");
      }

      // Check if a subscription already exists for this Strava app
      const existingRes = await fetch(
        `https://www.strava.com/api/v3/push_subscriptions?client_id=${encodeURIComponent(
          clientId
        )}&client_secret=${encodeURIComponent(clientSecret)}`
      );
      if (existingRes.ok) {
        const subs = (await existingRes.json()) as Array<{
          id: number;
          callback_url: string;
        }>;
        const matching = subs.find((s) => s.callback_url === CALLBACK_URL);
        if (matching) {
          await admin
            .from("profiles")
            .update({ strava_subscription_id: String(matching.id) })
            .eq("id", user.id);
          return jsonResponse({
            status: "already_registered",
            subscriptionId: String(matching.id),
            callbackUrl: CALLBACK_URL,
          });
        }
        if (subs.length > 0) {
          return errorResponse(
            `This Strava app already has a webhook registered for ${subs[0].callback_url} (ID: ${subs[0].id}). Delete it in Strava or use a fresh Strava API app.`,
            409
          );
        }
      }

      // Register new push subscription (Strava immediately calls GET on CALLBACK_URL)
      const form = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        callback_url: CALLBACK_URL,
        verify_token: String(verifyToken),
      });

      const createRes = await fetch("https://www.strava.com/api/v3/push_subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });

      const createText = await createRes.text();
      if (!createRes.ok) {
        return errorResponse(
          `Strava rejected webhook registration (HTTP ${createRes.status}): ${createText.slice(
            0,
            250
          )}`,
          400
        );
      }

      const created = JSON.parse(createText) as { id: number };
      await admin
        .from("profiles")
        .update({ strava_subscription_id: String(created.id) })
        .eq("id", user.id);

      return jsonResponse({
        status: "registered",
        subscriptionId: String(created.id),
        callbackUrl: CALLBACK_URL,
      });
    }

    // 3. Incoming Strava Activity Event (POST from Strava servers)
    const objectType = String(body?.object_type ?? "");
    const aspectType = String(body?.aspect_type ?? "");
    const ownerId = body?.owner_id !== undefined ? String(body.owner_id) : "";

    // Strava expects a fast 200 OK for all events (even ones we ignore)
    if (objectType !== "activity" || aspectType !== "create" || !ownerId) {
      return jsonResponse({ received: true, ignored: true });
    }

    const { data: matchingProfiles } = await admin
      .from("profiles")
      .select("id")
      .eq("strava_athlete_id", ownerId)
      .eq("auto_sync_enabled", true);

    if (!matchingProfiles || matchingProfiles.length === 0) {
      return jsonResponse({ received: true, matchedUsers: 0 });
    }

    const { data: internalSecret } = await admin.rpc("gw_get_internal_secret", {
      p_name: "garminwhoosh_cron_secret",
    });

    if (internalSecret) {
      const triggerJob = (async () => {
        // Brief pause to let MyWhoosh finalize the FIT file on S3
        await new Promise((r) => setTimeout(r, 3000));
        for (const prof of matchingProfiles) {
          await fetch(`${supabaseUrl}/functions/v1/sync-worker`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-cron-secret": String(internalSecret),
            },
            body: JSON.stringify({
              trigger: "webhook",
              userId: prof.id,
            }),
          });
        }
      })();

      if (typeof EdgeRuntime !== "undefined" && typeof EdgeRuntime.waitUntil === "function") {
        EdgeRuntime.waitUntil(triggerJob);
      } else {
        await triggerJob;
      }
    }

    return jsonResponse({
      received: true,
      queuedUsers: matchingProfiles.length,
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : String(err), 400);
  }
});
