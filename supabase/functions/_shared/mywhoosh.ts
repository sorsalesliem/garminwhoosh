export interface MyWhooshSecret {
  email: string;
  password: string;
  accessToken?: string;
  refreshToken?: string;
  whooshId?: string;
  deviceId?: string;
  expiresAt?: number;
}

export interface MyWhooshRemoteActivity {
  id: string;
  activityFileId: string;
  title: string;
  startedAt: string | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  fitUrl: string | null;
}

const LOGIN_URL = "https://services.mywhoosh.com/http-service/api/login";
const ACTIVITIES_BASE = "https://service14.mywhoosh.com/v2";

function parseDurationString(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw !== "string" || !raw.trim()) return null;
  const clean = raw.split(".")[0];
  const parts = clean.split(":").map((p) => Number(p));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

function decodeJwtExpMs(token: string): number | undefined {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return undefined;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) {
      return payload.exp * 1000;
    }
  } catch {
    // ignore non-JWT tokens
  }
  return undefined;
}

export async function loginMyWhoosh(
  email: string,
  password: string,
  existingDeviceId?: string
): Promise<MyWhooshSecret> {
  const deviceId = existingDeviceId || crypto.randomUUID();
  const platforms = ["Web", "Android"];
  let lastError = "MyWhoosh login failed.";

  for (const platform of platforms) {
    const res = await fetch(LOGIN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        Username: email,
        Password: password,
        Platform: platform,
        Action: 1001,
        CorrelationId: crypto.randomUUID(),
        DeviceId: deviceId,
        Authorization: "",
      }),
    });

    const text = await res.text();
    let result: {
      Success?: boolean;
      Message?: string;
      AccessToken?: string;
      RefreshToken?: string;
      WhooshId?: string;
    } = {};
    try {
      result = JSON.parse(text);
    } catch {
      lastError = `MyWhoosh login returned non-JSON (HTTP ${res.status})`;
      continue;
    }

    if (res.ok && result.Success !== false && result.AccessToken) {
      return {
        email,
        password,
        accessToken: result.AccessToken,
        refreshToken: result.RefreshToken,
        whooshId: result.WhooshId,
        deviceId,
        expiresAt:
          decodeJwtExpMs(result.AccessToken) ?? Date.now() + 1000 * 60 * 60 * 24 * 7,
      };
    }

    lastError = result.Message ?? `HTTP ${res.status}`;
    // If invalid credentials, stop immediately
    if (/invalid|password|incorrect|not found/i.test(lastError)) {
      throw new Error(`MyWhoosh login failed: ${lastError}`);
    }
  }

  if (/already logged in/i.test(lastError)) {
    throw new Error(
      "MyWhoosh session expired while the MyWhoosh app is open on another device. Close MyWhoosh on your PC/tablet, wait 10 seconds, and retry Sync Now (future syncs will reuse the cached token)."
    );
  }

  throw new Error(`MyWhoosh login failed: ${lastError}`);
}

export async function ensureMyWhooshSession(
  secret: MyWhooshSecret
): Promise<{ secret: MyWhooshSecret; refreshed: boolean }> {
  // Always prefer reusing the existing accessToken so we never collide with an active MyWhoosh ride.
  // Only re-login if there is no token at all.
  if (secret.accessToken) {
    return { secret, refreshed: false };
  }
  const fresh = await loginMyWhoosh(secret.email, secret.password, secret.deviceId);
  return { secret: fresh, refreshed: true };
}

export class MyWhooshAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MyWhooshAuthError";
  }
}

export async function listMyWhooshActivities(
  secret: MyWhooshSecret,
  limit = 15
): Promise<MyWhooshRemoteActivity[]> {
  if (!secret.accessToken) {
    throw new MyWhooshAuthError("MyWhoosh access token missing.");
  }

  const activities: MyWhooshRemoteActivity[] = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages && activities.length < limit) {
    const res = await fetch(`${ACTIVITIES_BASE}/rider/profile/activities`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret.accessToken}`,
        Accept: "application/json",
      },
      body: JSON.stringify({ sortDate: "DESC", page }),
    });

    const text = await res.text();
    if (res.status === 401 || res.status === 403) {
      throw new MyWhooshAuthError(`MyWhoosh token expired (HTTP ${res.status})`);
    }
    if (!res.ok) {
      throw new Error(
        `MyWhoosh activities fetch failed (HTTP ${res.status}): ${text.slice(0, 200)}`
      );
    }

    const json = JSON.parse(text) as {
      data?: {
        results?: Array<{
          id?: string;
          title?: string;
          date?: number;
          activityFileId?: string;
          distance?: number;
          rideDuration?: string;
          startDatetime?: string;
        }>;
        totalPages?: number;
      };
    };

    const results = json.data?.results ?? [];
    totalPages = json.data?.totalPages ?? 1;

    for (const item of results) {
      if (!item.activityFileId) continue;
      const startedAt =
        item.startDatetime ??
        (typeof item.date === "number" && item.date > 0
          ? new Date(item.date * 1000).toISOString()
          : null);

      activities.push({
        id: String(item.id ?? item.activityFileId),
        activityFileId: String(item.activityFileId),
        title: item.title?.trim() || "MyWhoosh Ride",
        startedAt,
        durationSeconds: parseDurationString(item.rideDuration),
        distanceMeters:
          typeof item.distance === "number" && item.distance > 0
            ? Math.round(item.distance * 1000)
            : null,
        fitUrl: null,
      });

      if (activities.length >= limit) break;
    }

    page++;
  }

  return activities;
}

export async function downloadMyWhooshFit(
  secret: MyWhooshSecret,
  activity: MyWhooshRemoteActivity
): Promise<Uint8Array> {
  if (!secret.accessToken) {
    throw new MyWhooshAuthError("MyWhoosh access token missing.");
  }

  const res = await fetch(`${ACTIVITIES_BASE}/rider/profile/download-activity-file`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret.accessToken}`,
      Accept: "application/json",
    },
    body: JSON.stringify({ fileId: activity.activityFileId }),
  });

  const text = await res.text();
  if (res.status === 401 || res.status === 403) {
    throw new MyWhooshAuthError(`MyWhoosh token expired (HTTP ${res.status})`);
  }
  if (!res.ok) {
    throw new Error(
      `MyWhoosh FIT link request failed (HTTP ${res.status}): ${text.slice(0, 200)}`
    );
  }

  const json = JSON.parse(text) as { data?: string };
  if (!json.data) {
    throw new Error(`No pre-signed S3 URL returned for activity ${activity.id}`);
  }

  const s3Res = await fetch(json.data);
  if (!s3Res.ok) {
    throw new Error(`Failed to download FIT file from MyWhoosh S3 (HTTP ${s3Res.status})`);
  }

  const bytes = new Uint8Array(await s3Res.arrayBuffer());
  if (bytes.length <= 14) {
    throw new Error(`Downloaded FIT file for ${activity.id} was empty or invalid.`);
  }

  return bytes;
}
