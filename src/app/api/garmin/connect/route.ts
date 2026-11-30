import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  completeGarminMfaLocal,
  type GarminMfaState,
  initiateGarminLoginLocal,
} from "@/lib/garmin/auth";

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
        // Persist temporary MFA state encrypted in Supabase Vault (stateless across Workers)
        const { data, error } = await supabase.functions.invoke("connect-provider", {
          body: {
            action: "save_garmin_tokens",
            status: "mfa_required",
            secret: result.secret,
          },
        });
        if (error || data?.error) {
          throw new Error(data?.error ?? error?.message ?? "Failed to save MFA session");
        }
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

      const { data: mfaData, error: mfaErr } = await supabase.functions.invoke(
        "connect-provider",
        { body: { action: "get_garmin_mfa_state" } }
      );

      const mfaState = mfaData?.mfaState as GarminMfaState | undefined;
      if (mfaErr || !mfaState) {
        return NextResponse.json(
          { error: "Garmin MFA session expired or not found. Please sign in again." },
          { status: 400 }
        );
      }

      const result = await completeGarminMfaLocal(mfaState, mfaCode);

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
