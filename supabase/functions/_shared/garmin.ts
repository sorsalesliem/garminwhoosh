export interface GarminOAuth1Token {
  oauthToken: string;
  oauthTokenSecret: string;
  mfaToken?: string;
  domain: string;
}

export interface GarminOAuth2Token {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  expiresAt: number; // epoch ms
  refreshExpiresAt?: number;
}

export interface GarminMfaState {
  cookies: Record<string, string>;
  csrfToken: string;
  signinUrl: string;
  email: string;
  domain: string;
}

export interface GarminStoredSecret {
  email: string;
  domain: string;
  oauth1?: GarminOAuth1Token;
  oauth2?: GarminOAuth2Token;
  mfaState?: GarminMfaState;
}

export type GarminLoginResult =
  | {
      state: "connected";
      secret: GarminStoredSecret;
      displayName?: string;
    }
  | {
      state: "mfa_required";
      secret: GarminStoredSecret;
    };

export interface GarminUploadResult {
  status: "synced" | "duplicate";
  uploadId?: string;
  raw?: unknown;
}

interface OAuthConsumer {
  consumer_key: string;
  consumer_secret: string;
}

let cachedConsumer: OAuthConsumer | null = null;

const GARMIN_USER_AGENT = "GCM-iOS-5.7.2.1";
const SSO_USER_AGENT = "com.garmin.android.apps.connectmobile";

async function getOAuthConsumer(): Promise<OAuthConsumer> {
  if (cachedConsumer) return cachedConsumer;
  const res = await fetch("https://thegarth.s3.amazonaws.com/oauth_consumer.json");
  if (!res.ok) {
    throw new Error(`Failed to fetch Garmin OAuth consumer config (${res.status})`);
  }
  cachedConsumer = (await res.json()) as OAuthConsumer;
  return cachedConsumer;
}

function mergeCookies(
  existing: Record<string, string>,
  res: Response
): Record<string, string> {
  const next = { ...existing };
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : res.headers.get("set-cookie")
      ? [res.headers.get("set-cookie")!]
      : [];

  for (const raw of setCookies) {
    const firstPart = raw.split(";")[0];
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (name) next[name] = val;
    }
  }
  return next;
}

function formatCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function extractCsrfToken(html: string): string | null {
  const match = html.match(/name="_csrf"\s+value="([^"]+)"/);
  return match ? match[1] : null;
}

function extractSsoTicket(html: string): string | null {
  const match = html.match(/embed\?ticket=([^"&']+)/);
  return match ? match[1] : null;
}

function extractTitle(html: string): string {
  const match = html.match(/<title>([\s\S]*?)<\/title>/i);
  return match ? match[1].trim() : "";
}

function isMfaChallenge(html: string): boolean {
  const title = extractTitle(html);
  return (
    /mfa/i.test(title) ||
    /name=["']mfa-code["']/i.test(html) ||
    /id=["']mfa-code["']/i.test(html)
  );
}

function percentEncode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

async function hmacSha1Base64(key: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(data));
  let binary = "";
  const bytes = new Uint8Array(sig);
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

async function buildOAuth1Header(params: {
  method: string;
  url: string;
  queryParams?: Record<string, string>;
  bodyParams?: Record<string, string>;
  consumerKey: string;
  consumerSecret: string;
  token?: string;
  tokenSecret?: string;
}): Promise<string> {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: params.consumerKey,
    oauth_nonce: crypto.randomUUID().replace(/-/g, ""),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_version: "1.0",
  };
  if (params.token) {
    oauthParams.oauth_token = params.token;
  }

  const allParams: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(oauthParams)) allParams.push([k, v]);
  for (const [k, v] of Object.entries(params.queryParams ?? {})) allParams.push([k, v]);
  for (const [k, v] of Object.entries(params.bodyParams ?? {})) allParams.push([k, v]);

  allParams.sort(([aK, aV], [bK, bV]) =>
    aK === bK ? aV.localeCompare(bV) : aK.localeCompare(bK)
  );

  const paramString = allParams
    .map(([k, v]) => `${percentEncode(k)}=${percentEncode(v)}`)
    .join("&");

  const baseString = [
    params.method.toUpperCase(),
    percentEncode(params.url),
    percentEncode(paramString),
  ].join("&");

  const signingKey = `${percentEncode(params.consumerSecret)}&${percentEncode(
    params.tokenSecret ?? ""
  )}`;
  const signature = await hmacSha1Base64(signingKey, baseString);
  oauthParams.oauth_signature = signature;

  const headerParts = Object.entries(oauthParams)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${percentEncode(k)}="${percentEncode(v)}"`);

  return `OAuth ${headerParts.join(", ")}`;
}

async function exchangeTicketForOAuth1(
  ticket: string,
  domain: string
): Promise<GarminOAuth1Token> {
  const consumer = await getOAuthConsumer();
  const baseUrl = `https://connectapi.${domain}/oauth-service/oauth/preauthorized`;
  const queryParams = {
    ticket,
    "login-url": `https://sso.${domain}/sso/embed`,
    "accepts-mfa-tokens": "true",
  };

  const authHeader = await buildOAuth1Header({
    method: "GET",
    url: baseUrl,
    queryParams,
    consumerKey: consumer.consumer_key,
    consumerSecret: consumer.consumer_secret,
  });

  const qs = new URLSearchParams(queryParams).toString();
  const res = await fetch(`${baseUrl}?${qs}`, {
    method: "GET",
    headers: {
      Authorization: authHeader,
      "User-Agent": SSO_USER_AGENT,
    },
  });

  if (!res.ok) {
    throw new Error(`Garmin OAuth1 preauthorized exchange failed (${res.status})`);
  }

  const parsed = new URLSearchParams(await res.text());
  const oauthToken = parsed.get("oauth_token");
  const oauthTokenSecret = parsed.get("oauth_token_secret");
  if (!oauthToken || !oauthTokenSecret) {
    throw new Error("Garmin OAuth1 response did not contain tokens.");
  }

  return {
    oauthToken,
    oauthTokenSecret,
    mfaToken: parsed.get("mfa_token") ?? undefined,
    domain,
  };
}

export async function exchangeOAuth1ForOAuth2(
  oauth1: GarminOAuth1Token
): Promise<GarminOAuth2Token> {
  // 1. Prefer Cloudflare Worker edge proxy to avoid Garmin 429 blocks on AWS datacenter IPs
  const proxyUrl =
    Deno.env.get("GARMIN_REFRESH_PROXY_URL") ??
    "https://garminwhoosh.mark-587.workers.dev/api/garmin/refresh";
  try {
    const proxyHeaders: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const proxySecret = Deno.env.get("GARMIN_REFRESH_SECRET");
    if (proxySecret) proxyHeaders["x-refresh-secret"] = proxySecret;

    const proxyRes = await fetch(proxyUrl, {
      method: "POST",
      headers: proxyHeaders,
      body: JSON.stringify({ oauth1 }),
    });
    if (proxyRes.ok) {
      const data = (await proxyRes.json()) as { oauth2?: GarminOAuth2Token };
      if (data?.oauth2?.accessToken) {
        return data.oauth2;
      }
    }
  } catch {
    // Fall through to direct exchange
  }

  // 2. Direct fallback
  const consumer = await getOAuthConsumer();
  const url = `https://connectapi.${oauth1.domain}/oauth-service/oauth/exchange/user/2.0`;
  const bodyParams: Record<string, string> = {};
  if (oauth1.mfaToken) {
    bodyParams.mfa_token = oauth1.mfaToken;
  }

  const userAgents = ["com.garmin.android.apps.connectmobile", "GCM-iOS-5.7.2.1"];
  let lastStatus = 0;
  let lastBody = "";

  for (const ua of userAgents) {
    const authHeader = await buildOAuth1Header({
      method: "POST",
      url,
      bodyParams,
      consumerKey: consumer.consumer_key,
      consumerSecret: consumer.consumer_secret,
      token: oauth1.oauthToken,
      tokenSecret: oauth1.oauthTokenSecret,
    });

    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": ua,
      },
      body: new URLSearchParams(bodyParams).toString(),
    });

    if (res.ok) {
      const json = await res.json();
      const expiresIn = Number(json.expires_in ?? 3600);
      const refreshExpiresIn = json.refresh_token_expires_in
        ? Number(json.refresh_token_expires_in)
        : undefined;

      return {
        accessToken: json.access_token,
        refreshToken: json.refresh_token,
        tokenType: json.token_type ?? "Bearer",
        expiresAt: Date.now() + expiresIn * 1000,
        refreshExpiresAt: refreshExpiresIn
          ? Date.now() + refreshExpiresIn * 1000
          : undefined,
      };
    }

    lastStatus = res.status;
    lastBody = await res.text();
  }

  throw new Error(`Garmin OAuth2 exchange failed (${lastStatus}): ${lastBody.slice(0, 200)}`);
}

export async function initiateGarminLogin(
  email: string,
  password: string,
  domain = "garmin.com"
): Promise<GarminLoginResult> {
  const ssoBase = `https://sso.${domain}/sso`;
  const embedParams = new URLSearchParams({
    id: "gauth-widget",
    embedWidget: "true",
    gauthHost: ssoBase,
  });

  const signinParams = new URLSearchParams({
    id: "gauth-widget",
    embedWidget: "true",
    gauthHost: `${ssoBase}/embed`,
    service: `${ssoBase}/embed`,
    source: `${ssoBase}/embed`,
    redirectAfterAccountLoginUrl: `${ssoBase}/embed`,
    redirectAfterAccountCreationUrl: `${ssoBase}/embed`,
  });

  let cookies: Record<string, string> = {};

  // Step 1: Prime SSO session cookies
  const embedRes = await fetch(`${ssoBase}/embed?${embedParams.toString()}`, {
    headers: { "User-Agent": GARMIN_USER_AGENT },
  });
  cookies = mergeCookies(cookies, embedRes);

  // Step 2: Fetch signin form & CSRF token
  const signinUrl = `${ssoBase}/signin?${signinParams.toString()}`;
  const getSigninRes = await fetch(signinUrl, {
    headers: {
      "User-Agent": GARMIN_USER_AGENT,
      Cookie: formatCookieHeader(cookies),
      Referer: `${ssoBase}/embed`,
    },
  });
  cookies = mergeCookies(cookies, getSigninRes);
  const signinHtml = await getSigninRes.text();
  const csrfToken = extractCsrfToken(signinHtml);
  if (!csrfToken) {
    throw new Error(
      "Could not retrieve Garmin SSO CSRF token (Garmin may be rate-limiting or blocking this region)."
    );
  }

  // Step 3: Submit credentials
  const form = new URLSearchParams({
    username: email,
    password,
    embed: "true",
    _csrf: csrfToken,
  });

  const postSigninRes = await fetch(signinUrl, {
    method: "POST",
    headers: {
      "User-Agent": GARMIN_USER_AGENT,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: formatCookieHeader(cookies),
      Referer: signinUrl,
    },
    body: form.toString(),
  });
  cookies = mergeCookies(cookies, postSigninRes);
  const responseHtml = await postSigninRes.text();

  // 1. Check for SSO ticket FIRST (successful login without MFA)
  const ticket = extractSsoTicket(responseHtml);
  if (ticket) {
    const oauth1 = await exchangeTicketForOAuth1(ticket, domain);
    const oauth2 = await exchangeOAuth1ForOAuth2(oauth1);

    return {
      state: "connected",
      secret: {
        email,
        domain,
        oauth1,
        oauth2,
      },
      displayName: email,
    };
  }

  // 2. Only treat as MFA challenge if no ticket AND Garmin rendered the MFA form/title
  if (isMfaChallenge(responseHtml)) {
    const mfaCsrf = extractCsrfToken(responseHtml) ?? csrfToken;
    return {
      state: "mfa_required",
      secret: {
        email,
        domain,
        mfaState: {
          cookies,
          csrfToken: mfaCsrf,
          signinUrl,
          email,
          domain,
        },
      },
    };
  }

  const pageTitle = extractTitle(responseHtml);
  throw new Error(
    `Garmin Connect login failed (${pageTitle || `HTTP ${postSigninRes.status}`}). Check your email/password or try again if Garmin triggered a rate limit.`
  );
}

export async function completeGarminMfa(
  stored: GarminStoredSecret,
  mfaCode: string
): Promise<GarminLoginResult> {
  if (!stored.mfaState) {
    throw new Error("No pending Garmin MFA session found. Please sign in again.");
  }

  const { cookies, csrfToken, signinUrl, domain, email } = stored.mfaState;
  const ssoBase = `https://sso.${domain}/sso`;
  const verifyParams = new URLSearchParams(signinUrl.split("?")[1] ?? "");
  const verifyUrl = `${ssoBase}/verifyMFA/loginEnterMfaCode?${verifyParams.toString()}`;

  const form = new URLSearchParams({
    "mfa-code": mfaCode.trim(),
    embed: "true",
    _csrf: csrfToken,
    fromPage: "setupEnterMfaCode",
  });

  const res = await fetch(verifyUrl, {
    method: "POST",
    headers: {
      "User-Agent": GARMIN_USER_AGENT,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: formatCookieHeader(cookies),
      Referer: signinUrl,
    },
    body: form.toString(),
  });

  const html = await res.text();
  const ticket = extractSsoTicket(html);
  if (!ticket) {
    throw new Error("Garmin MFA verification failed. Double-check the 6-digit code and try again.");
  }

  const oauth1 = await exchangeTicketForOAuth1(ticket, domain);
  const oauth2 = await exchangeOAuth1ForOAuth2(oauth1);

  return {
    state: "connected",
    secret: {
      email,
      domain,
      oauth1,
      oauth2,
    },
    displayName: email,
  };
}

export async function ensureValidGarminTokens(
  secret: GarminStoredSecret
): Promise<{ secret: GarminStoredSecret; refreshed: boolean }> {
  if (secret.oauth2 && secret.oauth2.expiresAt > Date.now() + 5 * 60 * 1000) {
    return { secret, refreshed: false };
  }
  if (!secret.oauth1) {
    throw new Error("Garmin OAuth1 session missing. Please reconnect your Garmin account.");
  }
  const oauth2 = await exchangeOAuth1ForOAuth2(secret.oauth1);
  return {
    secret: {
      ...secret,
      oauth2,
    },
    refreshed: true,
  };
}

export async function uploadFitToGarmin(
  secret: GarminStoredSecret,
  fitBytes: Uint8Array,
  fileName: string
): Promise<{ result: GarminUploadResult; updatedSecret: GarminStoredSecret; refreshed: boolean }> {
  const { secret: validSecret, refreshed } = await ensureValidGarminTokens(secret);
  const domain = validSecret.domain || "garmin.com";
  const accessToken = validSecret.oauth2!.accessToken;

  const formData = new FormData();
  const blob = new Blob([fitBytes], { type: "application/octet-stream" });
  formData.append("file", blob, fileName.endsWith(".fit") ? fileName : `${fileName}.fit`);

  const res = await fetch(`https://connectapi.${domain}/upload-service/upload/.fit`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "DI-Backend": `connectapi.${domain}`,
      "User-Agent": SSO_USER_AGENT,
      NK: "NT",
    },
    body: formData,
  });

  if (res.status === 409) {
    return {
      result: { status: "duplicate" },
      updatedSecret: validSecret,
      refreshed,
    };
  }

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    // non-json response
  }

  if (!res.ok) {
    throw new Error(
      `Garmin upload failed (HTTP ${res.status}): ${
        (json.detailedImportResult as Record<string, unknown> | undefined)?.failures ??
        text.slice(0, 300)
      }`
    );
  }

  const detailed = json.detailedImportResult as Record<string, unknown> | undefined;
  const uploadId =
    detailed?.uploadUuid && typeof detailed.uploadUuid === "object"
      ? String((detailed.uploadUuid as Record<string, unknown>).uuid ?? "")
      : detailed?.uploadId
      ? String(detailed.uploadId)
      : undefined;

  return {
    result: {
      status: "synced",
      uploadId,
      raw: json,
    },
    updatedSecret: validSecret,
    refreshed,
  };
}
