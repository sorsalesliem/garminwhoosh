import { NextResponse } from "next/server";
import {
  exchangeOAuth1ForOAuth2,
  type GarminOAuth1Token,
} from "@/lib/garmin/auth";

export async function POST(request: Request) {
  try {
    const expectedSecret = process.env.GARMIN_REFRESH_SECRET;
    const providedSecret = request.headers.get("x-refresh-secret");

    if (expectedSecret && providedSecret !== expectedSecret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as { oauth1?: GarminOAuth1Token };
    const oauth1 = body?.oauth1;

    if (!oauth1?.oauthToken || !oauth1?.oauthTokenSecret || !oauth1?.domain) {
      return NextResponse.json(
        { error: "Missing Garmin OAuth1 credentials." },
        { status: 400 }
      );
    }

    const oauth2 = await exchangeOAuth1ForOAuth2(oauth1);
    return NextResponse.json({ oauth2 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 }
    );
  }
}
