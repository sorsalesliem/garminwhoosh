export interface MyWhooshSecret {
  email: string;
  password: string;
  accessToken?: string;
  refreshToken?: string;
  whooshId?: string;
  expiresAt?: number;
}

export interface MyWhooshRemoteActivity {
  id: string;
  title: string;
  startedAt: string | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  fitUrl: string | null;
}

const MYWHOOSH_UA = "MyWhoosh/4.0 (Android; GarminWhooshSync)";

function extractString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number" && Number.isFinite(val)) return String(val);
  }
  return null;
}

function extractNumber(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim() !== "" && !Number.isNaN(Number(val))) {
      return Number(val);
    }
  }
  return null;
}

export async function loginMyWhoosh(
  email: string,
  password: string
): Promise<MyWhooshSecret> {
  const correlationId = crypto.randomUUID();
  const deviceId = `gw-${correlationId.slice(0, 12)}`;

  const attempts: Array<{
    url: string;
    body: Record<string, unknown>;
  }> = [
    {
      url: "https://services.mywhoosh.com/http-service/api/login",
      body: {
        Username: email,
        Password: password,
        Platform: "Android",
        Action: 1001,
        CorrelationId: correlationId,
        DeviceId: deviceId,
        Authorization: "",
      },
    },
    {
      url: "https://services.mywhoosh.com/http-service/v1/login",
      body: {
        email,
        password,
        platform: "Android",
      },
    },
    {
      url: "https://event.mywhoosh.com/api/auth/login",
      body: {
        email,
        password,
      },
    },
  ];

  let lastError = "Unable to authenticate with MyWhoosh.";

  for (const attempt of attempts) {
    try {
      const res = await fetch(attempt.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": MYWHOOSH_UA,
          Accept: "application/json",
        },
        body: JSON.stringify(attempt.body),
      });

      const text = await res.text();
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(text);
      } catch {
        // non-JSON error page
      }

      if (!res.ok) {
        lastError =
          extractString(payload, ["message", "Message", "error", "Error"]) ??
          `MyWhoosh auth returned HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) {
          throw new Error(`MyWhoosh rejected credentials: ${lastError}`);
        }
        continue;
      }

      const data =
        (payload.data as Record<string, unknown> | undefined) ??
        (payload.Data as Record<string, unknown> | undefined) ??
        payload;

      const accessToken = extractString(data, [
        "AccessToken",
        "accessToken",
        "access_token",
        "token",
        "Token",
      ]);

      if (accessToken) {
        const whooshId =
          extractString(data, ["WhooshId", "whooshId", "userId", "UserId", "id"]) ??
          undefined;
        const refreshToken =
          extractString(data, ["RefreshToken", "refreshToken", "refresh_token"]) ??
          undefined;

        return {
          email,
          password,
          accessToken,
          refreshToken,
          whooshId,
          expiresAt: Date.now() + 1000 * 60 * 50, // refresh every 50 min
        };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (lastError.includes("rejected credentials")) {
        throw err;
      }
    }
  }

  throw new Error(lastError);
}

export async function ensureMyWhooshSession(
  secret: MyWhooshSecret
): Promise<MyWhooshSecret> {
  if (secret.accessToken && secret.expiresAt && secret.expiresAt > Date.now() + 60_000) {
    return secret;
  }
  return await loginMyWhoosh(secret.email, secret.password);
}

export async function listMyWhooshActivities(
  secret: MyWhooshSecret,
  limit = 15
): Promise<MyWhooshRemoteActivity[]> {
  if (!secret.accessToken) {
    throw new Error("MyWhoosh access token missing.");
  }

  const candidateUrls = [
    `https://services.mywhoosh.com/http-service/v1/rider/profile/activities?page=1&limit=${limit}`,
    `https://services.mywhoosh.com/ridelogs/api/v1/activities?limit=${limit}`,
    `https://event.mywhoosh.com/api/user/activities?page=1&limit=${limit}`,
  ];

  let lastError = "Unable to list MyWhoosh activities.";

  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secret.accessToken}`,
          "User-Agent": MYWHOOSH_UA,
          Accept: "application/json",
        },
      });

      if (!res.ok) {
        lastError = `MyWhoosh activities endpoint (${url}) returned HTTP ${res.status}`;
        continue;
      }

      const json = await res.json();
      const rawList = Array.isArray(json)
        ? json
        : Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json?.activities)
        ? json.activities
        : Array.isArray(json?.Data?.Activities)
        ? json.Data.Activities
        : Array.isArray(json?.results)
        ? json.results
        : null;

      if (!rawList) continue;

      return rawList
        .slice(0, limit)
        .map((entry: Record<string, unknown>) => {
          const id =
            extractString(entry, ["activityId", "ActivityId", "id", "Id", "fileId"]) ??
            crypto.randomUUID();
          const title =
            extractString(entry, ["title", "Title", "name", "Name", "routeName"]) ??
            `MyWhoosh Ride ${id.slice(0, 8)}`;
          const startedAt = extractString(entry, [
            "startedAt",
            "startTime",
            "StartTime",
            "date",
            "Date",
            "createdAt",
          ]);
          const durationSeconds = extractNumber(entry, [
            "durationSeconds",
            "duration",
            "Duration",
            "elapsedTime",
          ]);
          const distanceMeters = extractNumber(entry, [
            "distanceMeters",
            "distance",
            "Distance",
          ]);
          const fitUrl = extractString(entry, [
            "fitFileUrl",
            "FitFileUrl",
            "fitUrl",
            "fileUrl",
            "downloadUrl",
          ]);

          return {
            id,
            title,
            startedAt,
            durationSeconds: durationSeconds !== null ? Math.round(durationSeconds) : null,
            distanceMeters,
            fitUrl,
          };
        });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  throw new Error(
    `${lastError}. Note: MyWhoosh's private cloud endpoints can change without notice; you can always use Manual FIT Upload in the dashboard as an immediate fallback.`
  );
}

export async function downloadMyWhooshFit(
  secret: MyWhooshSecret,
  activity: MyWhooshRemoteActivity
): Promise<Uint8Array> {
  const candidateUrls: string[] = [];
  if (activity.fitUrl) candidateUrls.push(activity.fitUrl);
  candidateUrls.push(
    `https://services.mywhoosh.com/http-service/v1/rider/profile/activities/${encodeURIComponent(
      activity.id
    )}/fit`,
    `https://services.mywhoosh.com/ridelogs/api/v1/activities/${encodeURIComponent(
      activity.id
    )}/download`,
    `https://event.mywhoosh.com/api/user/activities/${encodeURIComponent(activity.id)}/fit`
  );

  for (const url of candidateUrls) {
    const isPresignedS3 = url.includes("amazonaws.com") || url.includes("X-Amz-Signature");
    const headers: Record<string, string> = {
      "User-Agent": MYWHOOSH_UA,
    };
    if (!isPresignedS3 && secret.accessToken) {
      headers["Authorization"] = `Bearer ${secret.accessToken}`;
    }

    const res = await fetch(url, { method: "GET", headers });
    if (!res.ok) continue;

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const json = await res.json();
      const presigned = extractString(json, [
        "url",
        "Url",
        "fitFileUrl",
        "downloadUrl",
        "signedUrl",
      ]);
      if (presigned) {
        const s3Res = await fetch(presigned);
        if (s3Res.ok) {
          return new Uint8Array(await s3Res.arrayBuffer());
        }
      }
      continue;
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 14) {
      return bytes;
    }
  }

  throw new Error(`Could not download FIT file for MyWhoosh activity ${activity.id}.`);
}
