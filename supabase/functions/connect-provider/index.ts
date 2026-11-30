import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { corsHeaders, errorResponse, jsonResponse } from "../_shared/cors.ts";
import { loginMyWhoosh } from "../_shared/mywhoosh.ts";
import {
  completeGarminMfa,
  type GarminStoredSecret,
  initiateGarminLogin,
} from "../_shared/garmin.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return errorResponse("Missing Authorization header", 401);
    }

    // Verify caller identity via user-scoped client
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

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const body = await req.json();
    const action = String(body.action ?? "");

    if (action === "connect_mywhoosh") {
      const email = String(body.email ?? "").trim();
      const password = String(body.password ?? "");
      if (!email || !password) {
        return errorResponse("MyWhoosh email and password are required.", 400);
      }

      const secret = await loginMyWhoosh(email, password);

      const { data: conn, error: upsertErr } = await admin
        .from("connections")
        .upsert(
          {
            user_id: user.id,
            provider: "mywhoosh",
            status: "connected",
            account_label: email,
            external_user_id: secret.whooshId ?? null,
            mfa_pending: false,
            last_error: null,
            token_expires_at: secret.expiresAt
              ? new Date(secret.expiresAt).toISOString()
              : null,
          },
          { onConflict: "user_id,provider" }
        )
        .select("id")
        .single();

      if (upsertErr || !conn) {
        throw new Error(upsertErr?.message ?? "Failed to save MyWhoosh connection");
      }

      const { error: vaultErr } = await admin.rpc("gw_upsert_secret", {
        p_connection_id: conn.id,
        p_user_id: user.id,
        p_provider: "mywhoosh",
        p_secret_json: JSON.stringify(secret),
      });
      if (vaultErr) throw new Error(vaultErr.message);

      return jsonResponse({
        status: "connected",
        provider: "mywhoosh",
        accountLabel: email,
      });
    }

    if (action === "connect_garmin") {
      const email = String(body.email ?? "").trim();
      const password = String(body.password ?? "");
      const domain = String(body.domain ?? "garmin.com").trim() || "garmin.com";

      if (!email || !password) {
        return errorResponse("Garmin Connect email and password are required.", 400);
      }

      const loginResult = await initiateGarminLogin(email, password, domain);
      const isMfa = loginResult.state === "mfa_required";

      const { data: conn, error: upsertErr } = await admin
        .from("connections")
        .upsert(
          {
            user_id: user.id,
            provider: "garmin",
            status: isMfa ? "mfa_required" : "connected",
            account_label: email,
            mfa_pending: isMfa,
            last_error: null,
            token_expires_at:
              !isMfa && loginResult.secret.oauth2?.expiresAt
                ? new Date(loginResult.secret.oauth2.expiresAt).toISOString()
                : null,
          },
          { onConflict: "user_id,provider" }
        )
        .select("id")
        .single();

      if (upsertErr || !conn) {
        throw new Error(upsertErr?.message ?? "Failed to save Garmin connection");
      }

      const { error: vaultErr } = await admin.rpc("gw_upsert_secret", {
        p_connection_id: conn.id,
        p_user_id: user.id,
        p_provider: "garmin",
        p_secret_json: JSON.stringify(loginResult.secret),
      });
      if (vaultErr) throw new Error(vaultErr.message);

      return jsonResponse({
        status: loginResult.state,
        provider: "garmin",
        accountLabel: email,
      });
    }

    if (action === "verify_garmin_mfa") {
      const mfaCode = String(body.mfaCode ?? "").trim();
      if (!mfaCode) {
        return errorResponse("Please enter the Garmin MFA security code.", 400);
      }

      const { data: rawSecret, error: getErr } = await admin.rpc("gw_get_secret", {
        p_user_id: user.id,
        p_provider: "garmin",
      });
      if (getErr || !rawSecret) {
        return errorResponse("No pending Garmin MFA session found. Please sign in again.", 400);
      }

      const stored = JSON.parse(rawSecret as string) as GarminStoredSecret;
      const verified = await completeGarminMfa(stored, mfaCode);

      const { data: conn, error: upsertErr } = await admin
        .from("connections")
        .upsert(
          {
            user_id: user.id,
            provider: "garmin",
            status: "connected",
            account_label: verified.secret.email,
            mfa_pending: false,
            last_error: null,
            token_expires_at: verified.secret.oauth2?.expiresAt
              ? new Date(verified.secret.oauth2.expiresAt).toISOString()
              : null,
          },
          { onConflict: "user_id,provider" }
        )
        .select("id")
        .single();

      if (upsertErr || !conn) {
        throw new Error(upsertErr?.message ?? "Failed to finalize Garmin connection");
      }

      const { error: vaultErr } = await admin.rpc("gw_upsert_secret", {
        p_connection_id: conn.id,
        p_user_id: user.id,
        p_provider: "garmin",
        p_secret_json: JSON.stringify(verified.secret),
      });
      if (vaultErr) throw new Error(vaultErr.message);

      return jsonResponse({
        status: "connected",
        provider: "garmin",
        accountLabel: verified.secret.email,
      });
    }

    if (action === "save_garmin_tokens") {
      const secret = body.secret as GarminStoredSecret | undefined;
      const status = body.status === "mfa_required" ? "mfa_required" : "connected";
      if (!secret?.email) {
        return errorResponse("Garmin token payload is missing email.", 400);
      }
      if (status === "connected" && (!secret.oauth1 || !secret.oauth2)) {
        return errorResponse("Garmin OAuth1 and OAuth2 tokens are required.", 400);
      }

      const { data: conn, error: upsertErr } = await admin
        .from("connections")
        .upsert(
          {
            user_id: user.id,
            provider: "garmin",
            status,
            account_label: secret.email,
            mfa_pending: status === "mfa_required",
            last_error: null,
            token_expires_at: secret.oauth2?.expiresAt
              ? new Date(secret.oauth2.expiresAt).toISOString()
              : null,
          },
          { onConflict: "user_id,provider" }
        )
        .select("id")
        .single();

      if (upsertErr || !conn) {
        throw new Error(upsertErr?.message ?? "Failed to save Garmin connection");
      }

      if (status === "connected") {
        const { error: vaultErr } = await admin.rpc("gw_upsert_secret", {
          p_connection_id: conn.id,
          p_user_id: user.id,
          p_provider: "garmin",
          p_secret_json: JSON.stringify(secret),
        });
        if (vaultErr) throw new Error(vaultErr.message);
      }

      return jsonResponse({
        status,
        provider: "garmin",
        accountLabel: secret.email,
      });
    }

    if (action === "disconnect") {
      const provider = String(body.provider ?? "");
      if (provider !== "mywhoosh" && provider !== "garmin") {
        return errorResponse("Invalid provider.", 400);
      }

      await admin.rpc("gw_clear_secret", {
        p_user_id: user.id,
        p_provider: provider,
      });

      await admin
        .from("connections")
        .update({
          status: "disconnected",
          mfa_pending: false,
          last_error: null,
          token_expires_at: null,
        })
        .eq("user_id", user.id)
        .eq("provider", provider);

      return jsonResponse({ status: "disconnected", provider });
    }

    return errorResponse(`Unsupported action: ${action}`, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return errorResponse(message, 400);
  }
});
