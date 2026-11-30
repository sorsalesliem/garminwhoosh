import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  completeGarminMfaLocal,
  type GarminMfaState,
  initiateGarminLoginLocal,
} from "@/lib/garmin/auth";

// Short-lived in-memory MFA handoff keyed by user_id (never leaves server)
const pendingMfaStore = new Map<string, { state: GarminMfaState; expiresAt: number }>();

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const action = String(body.action ?? "");

    if (action === "connect_garmin") {
      const email = String(body.email ?? "").trim();
      const password = String(body.password ?? "");
      const domain = String(body.domain ?? "garmin.com").trim() || "garmin.com";

      if (!email || !password) {
        return NextResponse.json(
          { error: "Garmin Connect email and password are required." },
          { status: 400 }
        );
      }

      const result = await initiateGarminLoginLocal(email, password, domain);

      if (result.state === "mfa_required" && result.secret.mfaState) {
        pendingMfaStore.set(user.id, {
          state: result.secret.mfaState,
          expiresAt: Date.now() + 10 * 60 * 1000,
        });
        // Persist mfa_required status in Supabase
        await supabase.functions.invoke("connect-provider", {
          body: {
            action: "save_garmin_tokens",
            status: "mfa_required",
            secret: { email, domain },
          },
        });
        return NextResponse.json({ status: "mfa_required", accountLabel: email });
      }

      const { data, error } = await supabase.functions.invoke("connect-provider", {
        body: {
          action: "save_garmin_tokens",
          status: "connected",
          secret: result.secret,
        },
      });

      if (error || data?.error) {
        throw new Error(data?.error ?? error?.message ?? "Failed to store Garmin tokens");
      }

      return NextResponse.json({ status: "connected", accountLabel: email });
    }

    if (action === "verify_garmin_mfa") {
      const mfaCode = String(body.mfaCode ?? "").trim();
      if (!mfaCode) {
        return NextResponse.json(
          { error: "Please enter the 6-digit Garmin MFA code." },
          { status: 400 }
        );
      }

      const pending = pendingMfaStore.get(user.id);
      if (!pending || pending.expiresAt < Date.now()) {
        pendingMfaStore.delete(user.id);
        return NextResponse.json(
          { error: "Garmin MFA session expired. Please sign in again." },
          { status: 400 }
        );
      }

      const result = await completeGarminMfaLocal(pending.state, mfaCode);
      pendingMfaStore.delete(user.id);

      const { data, error } = await supabase.functions.invoke("connect-provider", {
        body: {
          action: "save_garmin_tokens",
          status: "connected",
          secret: result.secret,
        },
      });

      if (error || data?.error) {
        throw new Error(data?.error ?? error?.message ?? "Failed to store Garmin tokens");
      }

      return NextResponse.json({
        status: "connected",
        accountLabel: result.secret.email,
      });
    }

    return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}
