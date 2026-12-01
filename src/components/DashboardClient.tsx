"use client";

import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  Activity as ActivityIcon,
  CheckCircle2,
  AlertTriangle,
  CloudUpload,
  Cpu,
  Download,
  Heart,
  History,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  Shield,
  Sparkles,
  Upload,
  XCircle,
  Zap,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { WhooshSyncLogo } from "@/components/Logo";
import {
  GARMIN_DEVICE_CATEGORIES,
  GARMIN_DEVICE_PRESETS,
  getGarminDevicePreset,
} from "@/lib/fit/devices";
import type { Activity, Connection, Profile, SyncLog } from "@/types/database";

interface DashboardClientProps {
  userEmail: string;
  userId: string;
  initialProfile: Profile;
  initialConnections: Connection[];
  initialActivities: Activity[];
  initialSyncLogs: SyncLog[];
}

type TabKey = "activities" | "logs" | "settings";

function formatDuration(sec: number | null): string {
  if (!sec || sec <= 0) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s}s`;
}

function formatDistance(meters: number | null): string {
  if (!meters || meters <= 0) return "—";
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(new Date(iso)) + " UTC";
}

export default function DashboardClient({
  userEmail,
  userId,
  initialProfile,
  initialConnections,
  initialActivities,
  initialSyncLogs,
}: DashboardClientProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [activeTab, setActiveTab] = useState<TabKey>("activities");
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const [connections, setConnections] = useState<Connection[]>(initialConnections);
  const [activities, setActivities] = useState<Activity[]>(initialActivities);
  const [syncLogs, setSyncLogs] = useState<SyncLog[]>(initialSyncLogs);

  // Toast / banner state
  const [banner, setBanner] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  // Provider forms
  const [mwEmail, setMwEmail] = useState("");
  const [mwPassword, setMwPassword] = useState("");
  const [mwLoading, setMwLoading] = useState(false);

  const [garminEmail, setGarminEmail] = useState("");
  const [garminPassword, setGarminPassword] = useState("");
  const [garminDomain, setGarminDomain] = useState("garmin.com");
  const [garminMfaCode, setGarminMfaCode] = useState("");
  const [garminLoading, setGarminLoading] = useState(false);

  // Sync & upload states
  const [syncing, setSyncing] = useState(false);
  const [uploadingFit, setUploadingFit] = useState(false);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadToGarmin, setUploadToGarmin] = useState(true);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [deviceSearch, setDeviceSearch] = useState("");

  // Strava instant webhook trigger states
  const [stravaAthleteId, setStravaAthleteId] = useState(
    initialProfile.strava_athlete_id ?? ""
  );
  const [stravaClientId, setStravaClientId] = useState("");
  const [stravaClientSecret, setStravaClientSecret] = useState("");
  const [savingStrava, setSavingStrava] = useState(false);
  const [registeringWebhook, setRegisteringWebhook] = useState(false);
  const [showWatchToken, setShowWatchToken] = useState(false);
  const [regeneratingToken, setRegeneratingToken] = useState(false);

  const mywhooshConn = connections.find((c) => c.provider === "mywhoosh");
  const garminConn = connections.find((c) => c.provider === "garmin");
  const bothConnected =
    mywhooshConn?.status === "connected" && garminConn?.status === "connected";

  const syncedCount = activities.filter(
    (a) => a.status === "synced" || a.status === "duplicate"
  ).length;
  const vo2EligibleCount = activities.filter((a) => a.vo2max_eligible).length;
  const avgPowerOverall = useMemo(() => {
    const withPwr = activities.filter((a) => (a.avg_power_watts ?? 0) > 0);
    if (withPwr.length === 0) return null;
    return Math.round(
      withPwr.reduce((sum, a) => sum + (a.avg_power_watts ?? 0), 0) / withPwr.length
    );
  }, [activities]);

  async function refreshData() {
    const [{ data: c }, { data: a }, { data: l }, { data: p }] = await Promise.all([
      supabase.from("connections").select("*").eq("user_id", userId),
      supabase
        .from("activities")
        .select("*")
        .eq("user_id", userId)
        .order("started_at", { ascending: false, nullsFirst: false })
        .limit(50),
      supabase
        .from("sync_logs")
        .select("*")
        .eq("user_id", userId)
        .order("started_at", { ascending: false })
        .limit(20),
      supabase.from("profiles").select("*").eq("id", userId).single(),
    ]);
    if (c) setConnections(c as Connection[]);
    if (a) setActivities(a as Activity[]);
    if (l) setSyncLogs(l as SyncLog[]);
    if (p) setProfile(p as Profile);
  }

  async function invokeEdgeFunction<T = Record<string, unknown>>(
    fnName: string,
    payload: Record<string, unknown>
  ): Promise<T> {
    const { data, error } = await supabase.functions.invoke(fnName, {
      body: payload,
    });
    if (error) {
      let msg = error.message;
      try {
        const ctx = (error as unknown as { context?: Response }).context;
        if (ctx) {
          const errJson = await ctx.json();
          if (errJson?.error) msg = errJson.error;
        }
      } catch {
        // fallback to default message
      }
      throw new Error(msg);
    }
    if (data?.error) {
      throw new Error(String(data.error));
    }
    return data as T;
  }

  async function handleConnectMyWhoosh(e: React.FormEvent) {
    e.preventDefault();
    setMwLoading(true);
    setBanner(null);
    try {
      await invokeEdgeFunction("connect-provider", {
        action: "connect_mywhoosh",
        email: mwEmail,
        password: mwPassword,
      });
      setMwPassword("");
      setBanner({
        type: "success",
        text: "MyWhoosh account connected and encrypted in Supabase Vault.",
      });
      await refreshData();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to connect MyWhoosh",
      });
    } finally {
      setMwLoading(false);
    }
  }

  async function handleConnectGarmin(e: React.FormEvent) {
    e.preventDefault();
    setGarminLoading(true);
    setBanner(null);
    try {
      const httpRes = await fetch("/api/garmin/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect_garmin",
          email: garminEmail,
          password: garminPassword,
          domain: garminDomain,
        }),
      });
      const res = await httpRes.json();
      if (!httpRes.ok || res?.error) {
        throw new Error(res?.error ?? `HTTP ${httpRes.status}`);
      }
      setGarminPassword("");
      if (res.status === "mfa_required") {
        setBanner({
          type: "info",
          text: "Garmin Connect requires your 2FA/MFA security code. Enter the 6-digit code below to finish linking.",
        });
      } else {
        setBanner({
          type: "success",
          text: "Garmin Connect linked! OAuth1 & OAuth2 tokens stored encrypted in Vault.",
        });
      }
      await refreshData();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to connect Garmin",
      });
    } finally {
      setGarminLoading(false);
    }
  }

  async function handleVerifyGarminMfa(e: React.FormEvent) {
    e.preventDefault();
    setGarminLoading(true);
    setBanner(null);
    try {
      const httpRes = await fetch("/api/garmin/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_garmin_mfa",
          mfaCode: garminMfaCode,
        }),
      });
      const res = await httpRes.json();
      if (!httpRes.ok || res?.error) {
        throw new Error(res?.error ?? `HTTP ${httpRes.status}`);
      }
      setGarminMfaCode("");
      setBanner({
        type: "success",
        text: "Garmin MFA verified! Your Garmin Connect session is now active.",
      });
      await refreshData();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "MFA verification failed",
      });
    } finally {
      setGarminLoading(false);
    }
  }

  async function handleDisconnect(provider: "mywhoosh" | "garmin") {
    setBanner(null);
    try {
      await invokeEdgeFunction("connect-provider", {
        action: "disconnect",
        provider,
      });
      setBanner({
        type: "info",
        text: `Disconnected ${provider === "mywhoosh" ? "MyWhoosh" : "Garmin Connect"} and cleared Vault credentials.`,
      });
      await refreshData();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to disconnect",
      });
    }
  }

  async function handleManualSync() {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await invokeEdgeFunction<{
        synced: number;
        skipped: number;
        found: number;
      }>("sync-worker", { trigger: "manual" });
      setBanner({
        type: "success",
        text: `Sync complete: ${res.synced} new ride(s) patched & uploaded to Garmin (${res.skipped} already synced).`,
      });
      await refreshData();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Sync failed",
      });
      await refreshData();
    } finally {
      setSyncing(false);
    }
  }

  async function handleManualFitUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFile) return;

    setUploadingFit(true);
    setBanner(null);
    try {
      const safeName = `${Date.now()}_${selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const storagePath = `${userId}/raw/${safeName}`;

      const { error: uploadErr } = await supabase.storage
        .from("fit-files")
        .upload(storagePath, selectedFile, {
          contentType: "application/octet-stream",
          upsert: true,
        });
      if (uploadErr) throw new Error(uploadErr.message);

      const res = await invokeEdgeFunction<{
        activity: Activity;
        downloadUrl: string | null;
      }>("process-upload", {
        storagePath,
        title: uploadTitle.trim() || selectedFile.name.replace(/\.fit$/i, ""),
        uploadToGarmin,
      });

      setSelectedFile(null);
      setUploadTitle("");
      setBanner({
        type: res.activity.status === "failed" ? "error" : "success",
        text:
          res.activity.status === "synced"
            ? `Patched as ${res.activity.patched_device_name} and uploaded to Garmin Connect!`
            : res.activity.status === "duplicate"
            ? "Patched FIT already exists in Garmin Connect (duplicate skipped)."
            : res.activity.error_message ??
              `FIT file patched as ${res.activity.patched_device_name} and ready for download.`,
      });
      await refreshData();
      setActiveTab("activities");
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "FIT processing failed",
      });
    } finally {
      setUploadingFit(false);
    }
  }

  async function handleDownloadPatched(activity: Activity) {
    if (!activity.patched_fit_path) return;
    const { data, error } = await supabase.storage
      .from("fit-files")
      .createSignedUrl(activity.patched_fit_path, 120);
    if (error || !data?.signedUrl) {
      setBanner({ type: "error", text: "Could not create download link." });
      return;
    }
    window.open(data.signedUrl, "_blank");
  }

  async function handleRetryGarmin(activityId: string) {
    setRetryingId(activityId);
    setBanner(null);
    try {
      const res = await invokeEdgeFunction<{ activity: Activity }>("process-upload", {
        action: "retry_garmin",
        activityId,
      });
      setBanner({
        type: res.activity.status === "failed" ? "error" : "success",
        text:
          res.activity.status === "synced"
            ? "Activity re-patched and synced to Garmin Connect!"
            : res.activity.status === "duplicate"
            ? "Activity already exists in Garmin Connect."
            : res.activity.error_message ?? "Retry failed",
      });
      await refreshData();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Retry failed",
      });
    } finally {
      setRetryingId(null);
    }
  }

  function handlePresetChange(key: string) {
    const preset = getGarminDevicePreset(key);
    setProfile((prev) => ({
      ...prev,
      garmin_device_key: preset.key,
      garmin_product_id: preset.productId,
      garmin_software_version: preset.defaultSoftwareVersion,
    }));
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setBanner(null);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          auto_sync_enabled: profile.auto_sync_enabled,
          garmin_device_key: profile.garmin_device_key,
          garmin_product_id: Number(profile.garmin_product_id),
          garmin_serial_number: Number(profile.garmin_serial_number),
          garmin_software_version: Number(profile.garmin_software_version),
          fix_session_averages: profile.fix_session_averages,
          strip_temperature: profile.strip_temperature,
          set_virtual_cycling: profile.set_virtual_cycling,
        })
        .eq("id", userId);
      if (error) throw new Error(error.message);
      setBanner({
        type: "success",
        text: "Garmin FIT device & VO2 Max settings saved.",
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save settings",
      });
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSaveStravaAthlete(e: React.FormEvent) {
    e.preventDefault();
    setSavingStrava(true);
    setBanner(null);
    try {
      const cleaned = stravaAthleteId.replace(/\D/g, "");
      const { error } = await supabase
        .from("profiles")
        .update({ strava_athlete_id: cleaned || null })
        .eq("id", userId);
      if (error) throw new Error(error.message);
      setStravaAthleteId(cleaned);
      setProfile((p) => ({ ...p, strava_athlete_id: cleaned || null }));
      setBanner({
        type: "success",
        text: cleaned
          ? `Strava Athlete ID ${cleaned} saved. Incoming Strava activity.create events will trigger instant MyWhoosh → Garmin sync.`
          : "Strava Athlete ID cleared.",
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save Strava Athlete ID",
      });
    } finally {
      setSavingStrava(false);
    }
  }

  async function handleRegisterStravaWebhook(e: React.FormEvent) {
    e.preventDefault();
    setRegisteringWebhook(true);
    setBanner(null);
    try {
      const res = await invokeEdgeFunction<{
        status: string;
        subscriptionId: string;
      }>("strava-webhook", {
        action: "register_subscription",
        clientId: stravaClientId,
        clientSecret: stravaClientSecret,
      });
      setStravaClientSecret("");
      setProfile((p) => ({ ...p, strava_subscription_id: res.subscriptionId }));
      setBanner({
        type: "success",
        text: `Strava webhook active (Subscription #${res.subscriptionId})! New rides uploaded to Strava will now trigger instant Garmin sync.`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to register Strava webhook",
      });
    } finally {
      setRegisteringWebhook(false);
    }
  }

  async function handleRegenerateWatchToken() {
    setRegeneratingToken(true);
    setBanner(null);
    try {
      const bytes = new Uint8Array(20);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      const nextToken = `gw_watch_${hex}`;
      const { error } = await supabase
        .from("profiles")
        .update({ watch_sync_token: nextToken })
        .eq("id", userId);
      if (error) throw new Error(error.message);
      setProfile((p) => ({ ...p, watch_sync_token: nextToken }));
      setShowWatchToken(true);
      setBanner({
        type: "success",
        text: "New Watch Sync Token generated! Update it in your Garmin Connect IQ app settings.",
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to regenerate token",
      });
    } finally {
      setRegeneratingToken(false);
    }
  }

  async function handleCopyWatchToken() {
    if (!profile.watch_sync_token) return;
    await navigator.clipboard.writeText(profile.watch_sync_token);
    setBanner({ type: "success", text: "Watch Sync Token copied to clipboard." });
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const currentPreset = getGarminDevicePreset(profile.garmin_device_key);

  return (
    <div className="min-h-screen bg-[#090d16]">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-[#090d16]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <WhooshSyncLogo size={38} className="shrink-0" />
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">
                WhooshSync
              </h1>
              <p className="text-xs text-slate-400">{userEmail}</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleManualSync}
              disabled={syncing || !bothConnected}
              title={
                bothConnected
                  ? "Poll MyWhoosh & sync new rides to Garmin Connect"
                  : "Connect both MyWhoosh and Garmin Connect first"
              }
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing..." : "Sync Now"}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        {/* Alert Banner */}
        {banner && (
          <div
            className={`mb-6 flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
              banner.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : banner.type === "error"
                ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                : "border-cyan-500/30 bg-cyan-500/10 text-cyan-200"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="ml-4 text-xs opacity-70 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Synced Rides</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-2 text-2xl font-bold text-white">{syncedCount}</p>
            <p className="mt-1 text-xs text-slate-500">
              {activities.length} total processed
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>VO2 Max Eligible</span>
              <Sparkles className="h-4 w-4 text-cyan-400" />
            </div>
            <p className="mt-2 text-2xl font-bold text-white">{vo2EligibleCount}</p>
            <p className="mt-1 text-xs text-slate-500">
              Power + HR + Garmin header verified
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Target Garmin Device</span>
              <Cpu className="h-4 w-4 text-violet-400" />
            </div>
            <p className="mt-2 truncate text-lg font-bold text-white">
              {currentPreset.name}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Product #{profile.garmin_product_id}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Avg Ride Power</span>
              <Zap className="h-4 w-4 text-amber-400" />
            </div>
            <p className="mt-2 text-2xl font-bold text-white">
              {avgPowerOverall ? `${avgPowerOverall} W` : "—"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Auto-sync:{" "}
              {!profile.auto_sync_enabled
                ? "Paused"
                : profile.strava_athlete_id && profile.strava_subscription_id
                ? "Strava Webhook (Instant)"
                : "Manual / Webhook Setup Needed"}
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                {
                  key: "activities",
                  label: `Synced Rides (${activities.length})`,
                  icon: ActivityIcon,
                },
                {
                  key: "logs",
                  label: "Sync Logs & Upload",
                  icon: History,
                },
                {
                  key: "settings",
                  label: "Settings",
                  icon: Settings,
                },
              ] as const
            ).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
                  activeTab === key
                    ? "bg-slate-800 text-cyan-300"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
                {key === "settings" && !bothConnected && (
                  <span
                    className="h-2 w-2 rounded-full bg-amber-400"
                    title="Account setup required"
                  />
                )}
              </button>
            ))}
          </div>

          {!bothConnected && activeTab !== "settings" && (
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className="text-xs font-medium text-amber-300 hover:text-amber-200"
            >
              Finish connecting accounts in Settings →
            </button>
          )}
        </div>

        {/* TAB 1 (MAIN): SYNCED RIDES */}
        {activeTab === "activities" && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white">Synced Rides</h2>
                <p className="text-xs text-slate-400">
                  Your recent MyWhoosh rides patched and synced to Garmin Connect
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("logs")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
              >
                <Upload className="h-3.5 w-3.5 text-cyan-400" />
                Manual Upload
              </button>
            </div>

            {activities.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 py-12 text-center">
                <p className="text-sm text-slate-400">No rides synced yet.</p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {!bothConnected && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("settings")}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-300"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      Connect MyWhoosh &amp; Garmin
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab("logs")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-semibold text-cyan-300 hover:bg-slate-700"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Manual FIT Upload
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="pb-3 pr-4 font-medium">Ride</th>
                      <th className="pb-3 pr-4 font-medium">Time / Dist</th>
                      <th className="pb-3 pr-4 font-medium">Power (Avg / NP)</th>
                      <th className="pb-3 pr-4 font-medium">HR</th>
                      <th className="pb-3 pr-4 font-medium">Telemetry</th>
                      <th className="pb-3 pr-4 font-medium">Status</th>
                      <th className="pb-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {activities.map((act) => (
                      <tr key={act.id} className="hover:bg-slate-800/30">
                        <td className="py-3.5 pr-4">
                          <p className="font-semibold text-white">{act.title}</p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {formatDate(act.started_at)} ·{" "}
                            {act.patched_device_name ?? "Unpatched"}
                          </p>
                        </td>
                        <td className="py-3.5 pr-4 text-slate-300">
                          <div>{formatDuration(act.duration_seconds)}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatDistance(act.distance_meters)}
                          </div>
                        </td>
                        <td className="py-3.5 pr-4 text-slate-200">
                          {act.avg_power_watts ? `${act.avg_power_watts} W` : "—"}
                          {act.normalized_power_watts ? (
                            <span className="ml-1 text-cyan-300">
                              / {act.normalized_power_watts} NP
                            </span>
                          ) : null}
                        </td>
                        <td className="py-3.5 pr-4 text-slate-300">
                          {act.avg_hr_bpm ? (
                            <span className="inline-flex items-center gap-1">
                              <Heart className="h-3 w-3 text-rose-400" />
                              {act.avg_hr_bpm} bpm
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="py-3.5 pr-4">
                          {act.vo2max_eligible ? (
                            <span
                              title={act.vo2max_eligibility_notes ?? ""}
                              className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Verified
                            </span>
                          ) : (
                            <span
                              title={act.vo2max_eligibility_notes ?? ""}
                              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              Check Data
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 pr-4">
                          <span
                            title={act.error_message ?? ""}
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                              act.status === "synced"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : act.status === "duplicate"
                                ? "bg-cyan-500/15 text-cyan-300"
                                : act.status === "failed"
                                ? "bg-rose-500/15 text-rose-300"
                                : "bg-slate-800 text-slate-300"
                            }`}
                          >
                            {act.status === "failed" && <XCircle className="h-3 w-3" />}
                            {act.status}
                          </span>
                        </td>
                        <td className="py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            {act.patched_fit_path && (
                              <button
                                type="button"
                                onClick={() => handleDownloadPatched(act)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                              >
                                <Download className="h-3 w-3" />
                                .FIT
                              </button>
                            )}
                            {(act.status === "failed" || act.status === "patched") && (
                              <button
                                type="button"
                                disabled={retryingId === act.id}
                                onClick={() => handleRetryGarmin(act.id)}
                                className="inline-flex items-center gap-1 rounded-md bg-cyan-500/20 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-500/30 disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${
                                    retryingId === act.id ? "animate-spin" : ""
                                  }`}
                                />
                                Push
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: SYNC LOGS & MANUAL UPLOAD */}
        {activeTab === "logs" && (
          <div className="grid gap-6 lg:grid-cols-5">
            {/* Sync History */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-3">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-white">Sync Logs</h2>
                  <p className="text-xs text-slate-400">
                    Recent manual, webhook, and watch sync attempts
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                  <Shield className="h-3.5 w-3.5 text-cyan-400" />
                  Encrypted at rest
                </span>
              </div>
              {syncLogs.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No sync runs yet. Connect both accounts in Settings and click &ldquo;Sync
                  Now&rdquo;, or upload a .fit file manually.
                </p>
              ) : (
                <div className="space-y-2">
                  {syncLogs.map((log) => (
                    <div
                      key={log.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-4 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            log.status === "success"
                              ? "bg-emerald-400"
                              : log.status === "failed"
                              ? "bg-rose-400"
                              : "bg-cyan-400"
                          }`}
                        />
                        <span className="font-medium uppercase text-slate-400">
                          {log.trigger_type === "cron" ? "AUTO" : log.trigger_type}
                        </span>
                        <span className="text-slate-200">{log.message ?? log.status}</span>
                      </div>
                      <span className="text-slate-500">{formatDate(log.started_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Manual FIT Uploader */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-2">
              <h2 className="text-base font-bold text-white">Manual FIT Upload</h2>
              <p className="mt-1 text-xs text-slate-400">
                Fallback if automatic sync fails. Upload a MyWhoosh{" "}
                <code className="text-cyan-300">.fit</code> file to patch it as{" "}
                <strong>{currentPreset.name}</strong> and push it straight to Garmin
                Connect.
              </p>

              <form onSubmit={handleManualFitUpload} className="mt-5 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Activity Title (optional)
                  </label>
                  <input
                    type="text"
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    placeholder="e.g., MyWhoosh Arabia Tempo Ride"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Select .FIT File
                  </label>
                  <input
                    type="file"
                    accept=".fit,application/octet-stream"
                    required
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    className="block w-full rounded-lg border border-dashed border-slate-700 bg-slate-950 p-4 text-xs text-slate-300 file:mr-4 file:rounded-md file:border-0 file:bg-cyan-400 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-950 hover:file:bg-cyan-300"
                  />
                </div>

                <label className="flex items-center gap-2.5 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={uploadToGarmin}
                    onChange={(e) => setUploadToGarmin(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-cyan-400"
                  />
                  Automatically upload patched FIT file to Garmin Connect
                </label>

                <button
                  type="submit"
                  disabled={uploadingFit || !selectedFile}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-400 to-emerald-400 px-4 py-2.5 text-xs font-bold text-slate-950 hover:opacity-95 disabled:opacity-50"
                >
                  {uploadingFit ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CloudUpload className="h-4 w-4" />
                  )}
                  {uploadingFit
                    ? "Patching & Processing..."
                    : uploadToGarmin
                    ? "Patch & Upload to Garmin Connect"
                    : "Patch FIT & Save for Download"}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* TAB 3: SETTINGS (CONNECTIONS, WEBHOOK, WATCH TOKEN, GARMIN DEVICE) */}
        {activeTab === "settings" && (
          <div className="space-y-8">
            {/* Account Connections */}
            <div className="grid gap-6 md:grid-cols-2">
              {/* MyWhoosh Card */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-white">MyWhoosh Cloud</h2>
                    <p className="text-xs text-slate-400">
                      Source account synced via webhook, watch app, or Sync Now
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                      mywhooshConn?.status === "connected"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {mywhooshConn?.status === "connected" ? "Connected" : "Not Connected"}
                  </span>
                </div>

                {mywhooshConn?.status === "connected" ? (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs">
                      <p className="text-slate-400">Linked Account</p>
                      <p className="mt-1 font-medium text-white">
                        {mywhooshConn.account_label}
                      </p>
                      {mywhooshConn.last_sync_at && (
                        <p className="mt-2 text-slate-500">
                          Last synced: {formatDate(mywhooshConn.last_sync_at)}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDisconnect("mywhoosh")}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                    >
                      Disconnect MyWhoosh
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleConnectMyWhoosh} className="space-y-3">
                    <input
                      type="email"
                      required
                      value={mwEmail}
                      onChange={(e) => setMwEmail(e.target.value)}
                      placeholder="MyWhoosh email"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      value={mwPassword}
                      onChange={(e) => setMwPassword(e.target.value)}
                      placeholder="MyWhoosh password"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={mwLoading}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-cyan-300 disabled:opacity-60"
                    >
                      {mwLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Connect MyWhoosh
                    </button>
                  </form>
                )}
              </div>

              {/* Garmin Connect Card */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-white">Garmin Connect</h2>
                    <p className="text-xs text-slate-400">
                      Destination account with automatic OAuth token refresh &amp; MFA
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                      garminConn?.status === "connected"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : garminConn?.status === "mfa_required"
                        ? "bg-amber-500/15 text-amber-300"
                        : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {garminConn?.status === "connected"
                      ? "Connected"
                      : garminConn?.status === "mfa_required"
                      ? "MFA Pending"
                      : "Not Connected"}
                  </span>
                </div>

                {garminConn?.status === "connected" ? (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs">
                      <p className="text-slate-400">Linked Garmin Account</p>
                      <p className="mt-1 font-medium text-white">
                        {garminConn.account_label}
                      </p>
                      {garminConn.last_sync_at && (
                        <p className="mt-2 text-slate-500">
                          Last synced: {formatDate(garminConn.last_sync_at)}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDisconnect("garmin")}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                    >
                      Disconnect Garmin
                    </button>
                  </div>
                ) : garminConn?.status === "mfa_required" ? (
                  <form onSubmit={handleVerifyGarminMfa} className="space-y-3">
                    <p className="text-xs text-amber-200">
                      Enter the 6-digit security code Garmin sent to your email or
                      authenticator app for <strong>{garminConn.account_label}</strong>.
                    </p>
                    <input
                      type="text"
                      required
                      value={garminMfaCode}
                      onChange={(e) => setGarminMfaCode(e.target.value)}
                      placeholder="123456"
                      className="w-full rounded-lg border border-amber-500/40 bg-slate-950 px-3.5 py-2 text-center font-mono text-base tracking-widest text-white focus:border-amber-400 focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={garminLoading}
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-60"
                      >
                        {garminLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Verify MFA Code
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDisconnect("garmin")}
                        className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleConnectGarmin} className="space-y-3">
                    <input
                      type="email"
                      required
                      value={garminEmail}
                      onChange={(e) => setGarminEmail(e.target.value)}
                      placeholder="Garmin Connect email"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      value={garminPassword}
                      onChange={(e) => setGarminPassword(e.target.value)}
                      placeholder="Garmin Connect password"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span>Region:</span>
                      <select
                        value={garminDomain}
                        onChange={(e) => setGarminDomain(e.target.value)}
                        className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                      >
                        <option value="garmin.com">Global (garmin.com)</option>
                        <option value="garmin.cn">China (garmin.cn)</option>
                      </select>
                    </div>
                    <button
                      type="submit"
                      disabled={garminLoading}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-300 disabled:opacity-60"
                    >
                      {garminLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Connect Garmin Connect
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* Strava Instant Webhook Trigger Card */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-white">
                    Strava Instant Webhook Trigger
                  </h2>
                  <p className="text-xs text-slate-400">
                    When MyWhoosh auto-uploads your ride to Strava, Strava pings
                    WhooshSync immediately to pull, patch &amp; sync your .FIT file to
                    Garmin Connect.
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    profile.strava_athlete_id && profile.strava_subscription_id
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {profile.strava_athlete_id && profile.strava_subscription_id
                    ? `Active (#${profile.strava_subscription_id})`
                    : "Setup Needed"}
                </span>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <form onSubmit={handleSaveStravaAthlete} className="space-y-3">
                  <label className="block text-xs font-medium text-slate-300">
                    1. Your Strava Athlete ID
                  </label>
                  <p className="text-[11px] text-slate-500">
                    Found in your Strava profile URL:{" "}
                    <code className="text-cyan-300">strava.com/athletes/12345678</code>
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={stravaAthleteId}
                      onChange={(e) => setStravaAthleteId(e.target.value)}
                      placeholder="e.g. 12345678"
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingStrava}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-semibold text-cyan-300 hover:bg-slate-700 disabled:opacity-50"
                    >
                      {savingStrava && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Save ID
                    </button>
                  </div>
                </form>

                <form onSubmit={handleRegisterStravaWebhook} className="space-y-3">
                  <label className="block text-xs font-medium text-slate-300">
                    2. Register Strava Push Subscription (one-time)
                  </label>
                  <p className="text-[11px] text-slate-500">
                    From{" "}
                    <code className="text-cyan-300">strava.com/settings/api</code> — Client
                    Secret is used once to register the webhook and never stored.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={stravaClientId}
                      onChange={(e) => setStravaClientId(e.target.value)}
                      placeholder="Strava Client ID"
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                    <input
                      type="password"
                      required
                      value={stravaClientSecret}
                      onChange={(e) => setStravaClientSecret(e.target.value)}
                      placeholder="Strava Client Secret"
                      className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={registeringWebhook}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
                  >
                    {registeringWebhook && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {profile.strava_subscription_id
                      ? "Re-verify Strava Webhook"
                      : "Register Strava Webhook"}
                  </button>
                </form>
              </div>
            </div>

            {/* Garmin Watch App (Connect IQ) Card */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-white">
                    Garmin Watch App (Connect IQ)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Press START on your Garmin watch to immediately check MyWhoosh and
                    sync new rides to Garmin Connect over Bluetooth.
                  </p>
                </div>
                <span className="rounded-full bg-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-cyan-300">
                  Monkey C Ready
                </span>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">
                    Your Personal Watch Sync Token
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowWatchToken((v) => !v)}
                      className="rounded-md border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                    >
                      {showWatchToken ? "Hide" : "Reveal"}
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyWatchToken}
                      className="rounded-md bg-cyan-400 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-cyan-300"
                    >
                      Copy Token
                    </button>
                    <button
                      type="button"
                      disabled={regeneratingToken}
                      onClick={handleRegenerateWatchToken}
                      className="rounded-md border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                    >
                      {regeneratingToken ? "..." : "Regenerate"}
                    </button>
                  </div>
                </div>
                <code className="block overflow-x-auto rounded-lg bg-slate-900 px-3 py-2 font-mono text-xs text-cyan-300">
                  {profile.watch_sync_token
                    ? showWatchToken
                      ? profile.watch_sync_token
                      : `${profile.watch_sync_token.slice(0, 14)}••••••••••••••••••••••••`
                    : "Not generated yet"}
                </code>
                <p className="text-[11px] text-slate-500">
                  Paste this token into the WhooshSync Connect IQ app settings (source
                  included in <code className="text-slate-300">garmin-watch-app/</code>).
                </p>
              </div>
            </div>

            {/* Garmin Device Profile & FIT Patching Rules */}
            <form
              onSubmit={handleSaveSettings}
              className="space-y-6 rounded-2xl border border-slate-800 bg-slate-900/60 p-6"
            >
              <div>
                <h2 className="text-base font-bold text-white">
                  Garmin Device Profile &amp; FIT Patching Rules
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Garmin Connect only runs Firstbeat Cycling VO2 Max, Training Load, and
                  Training Status on activities recorded by a supported Garmin device. For
                  best Physio TrueUp results, match a Garmin device registered on your
                  account.
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="block text-xs font-medium text-slate-300">
                      Garmin Device Preset ({GARMIN_DEVICE_PRESETS.length} official FIT SDK models)
                    </label>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        currentPreset.supportsCyclingVo2Max
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {currentPreset.supportsCyclingVo2Max
                        ? "Cycling VO2 Max Ready"
                        : "Limited VO2 Max"}
                    </span>
                  </div>
                  <input
                    type="text"
                    value={deviceSearch}
                    onChange={(e) => setDeviceSearch(e.target.value)}
                    placeholder="Filter devices (e.g. Edge 1050, Fenix 8, Forerunner 965, Instinct 3)..."
                    className="mb-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                  />
                  <select
                    value={profile.garmin_device_key}
                    onChange={(e) => handlePresetChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  >
                    {GARMIN_DEVICE_CATEGORIES.map((category) => {
                      const q = deviceSearch.trim().toLowerCase();
                      const items = GARMIN_DEVICE_PRESETS.filter(
                        (d) =>
                          d.category === category &&
                          (!q ||
                            d.name.toLowerCase().includes(q) ||
                            d.category.toLowerCase().includes(q) ||
                            String(d.productId).includes(q))
                      );
                      if (items.length === 0) return null;
                      return (
                        <optgroup key={category} label={category}>
                          {items.map((d) => (
                            <option key={d.key} value={d.key}>
                              {d.name} (ID: {d.productId})
                              {d.supportsCyclingVo2Max ? " ★" : ""}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </select>
                  <p className="mt-1.5 text-[11px] text-cyan-300/80">
                    {currentPreset.notes} (★ = full Cycling VO2 Max &amp; Training Status)
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Product ID
                    </label>
                    <input
                      type="number"
                      required
                      value={profile.garmin_product_id}
                      onChange={(e) =>
                        setProfile((p) => ({
                          ...p,
                          garmin_product_id: Number(e.target.value),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Serial Number
                    </label>
                    <input
                      type="number"
                      required
                      value={profile.garmin_serial_number}
                      onChange={(e) =>
                        setProfile((p) => ({
                          ...p,
                          garmin_serial_number: Number(e.target.value),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Firmware Version
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={profile.garmin_software_version}
                      onChange={(e) =>
                        setProfile((p) => ({
                          ...p,
                          garmin_software_version: Number(e.target.value),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                  <label className="flex items-start gap-3 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={profile.auto_sync_enabled}
                      onChange={(e) =>
                        setProfile((p) => ({ ...p, auto_sync_enabled: e.target.checked }))
                      }
                      className="mt-0.5 h-4 w-4 accent-cyan-400"
                    />
                    <span>
                      <strong className="block text-white">
                        Enable Automatic Webhook Sync
                      </strong>
                      When Strava notifies WhooshSync of a new ride, automatically pull,
                      patch &amp; upload your MyWhoosh .FIT file to Garmin Connect.
                    </span>
                  </label>

                  <label className="flex items-start gap-3 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={profile.fix_session_averages}
                      onChange={(e) =>
                        setProfile((p) => ({
                          ...p,
                          fix_session_averages: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-4 w-4 accent-cyan-400"
                    />
                    <span>
                      <strong className="block text-white">
                        Recompute Missing Session Power, NP &amp; HR Averages
                      </strong>
                      Fixes MyWhoosh FIT files that omit session summary fields or 30s
                      Normalized Power.
                    </span>
                  </label>

                  <label className="flex items-start gap-3 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={profile.set_virtual_cycling}
                      onChange={(e) =>
                        setProfile((p) => ({
                          ...p,
                          set_virtual_cycling: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-4 w-4 accent-cyan-400"
                    />
                    <span>
                      <strong className="block text-white">
                        Classify as Virtual Cycling (sport=cycling, sub_sport=virtual_activity)
                      </strong>
                      Ensures Garmin classifies rides accurately while retaining Cycling
                      VO2 Max eligibility.
                    </span>
                  </label>

                  <label className="flex items-start gap-3 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={profile.strip_temperature}
                      onChange={(e) =>
                        setProfile((p) => ({ ...p, strip_temperature: e.target.checked }))
                      }
                      className="mt-0.5 h-4 w-4 accent-cyan-400"
                    />
                    <span>
                      <strong className="block text-white">
                        Strip Bogus Indoor Temperature
                      </strong>
                      Removes fake 0°C / 25°C indoor temperature values written by MyWhoosh.
                    </span>
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-cyan-300 disabled:opacity-60"
              >
                {savingSettings && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Device &amp; Patching Settings
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
