import Link from "next/link";
import { Activity, Cpu, ShieldCheck, Zap, ArrowRight, RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/server";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_rgba(6,182,212,0.14),_transparent_55%)]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-emerald-400 text-slate-950 shadow-lg shadow-cyan-500/20">
            <Activity className="h-5 w-5" />
          </div>
          <span className="text-lg font-bold tracking-tight">GarminWhoosh</span>
        </div>

        <nav className="flex items-center gap-3">
          {user ? (
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300"
            >
              Open Dashboard
              <ArrowRight className="h-4 w-4" />
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-lg px-4 py-2 text-sm font-medium text-slate-300 transition hover:text-white"
              >
                Sign In
              </Link>
              <Link
                href="/login?mode=signup"
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300"
              >
                Get Started
                <ArrowRight className="h-4 w-4" />
              </Link>
            </>
          )}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-6 pb-24 pt-16">
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-1 text-xs font-medium text-cyan-300">
            <Zap className="h-3.5 w-3.5" />
            Built on Supabase Vault, Edge Functions &amp; pg_cron
          </div>
          <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-6xl">
            MyWhoosh rides, counted by{" "}
            <span className="bg-gradient-to-r from-cyan-400 to-emerald-400 bg-clip-text text-transparent">
              Garmin VO2 Max
            </span>
          </h1>
          <p className="mt-6 text-lg leading-relaxed text-slate-400">
            Automatically sync every MyWhoosh indoor ride to Garmin Connect with
            properly stamped Garmin Edge/Watch FIT headers, normalized power &amp; HR
            session metrics, and full Cycling VO2 Max &amp; Training Status eligibility.
          </p>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            <Link
              href={user ? "/dashboard" : "/login?mode=signup"}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-emerald-400 px-6 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:opacity-95"
            >
              {user ? "Go to Your Sync Dashboard" : "Create Free Account"}
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/login"
              className="rounded-xl border border-slate-700 bg-slate-900/70 px-6 py-3.5 text-sm font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
            >
              Sign In
            </Link>
          </div>
        </div>

        <section className="mt-24 grid gap-6 md:grid-cols-3">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400">
              <Cpu className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-semibold text-white">
              Native Garmin FIT Patching
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Rewrites <code className="text-cyan-300">file_id</code>,{" "}
              <code className="text-cyan-300">file_creator</code>, and{" "}
              <code className="text-cyan-300">device_info</code> to your chosen Garmin
              Edge or Watch, recomputes missing Normalized Power &amp; HR averages, and
              strips bogus indoor temperatures.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
              <RefreshCw className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-semibold text-white">
              Automatic 15-Min Cloud Sync
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Supabase <code className="text-emerald-300">pg_cron</code> polls MyWhoosh
              in the background, patches new rides, and uploads them to Garmin Connect
              with duplicate detection—plus instant manual FIT upload anytime.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-violet-500/10 text-violet-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-semibold text-white">
              Vault-Encrypted &amp; MFA Ready
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Supports Garmin Connect 2FA/MFA verification and caches OAuth1/OAuth2
              session tokens encrypted inside Supabase Vault with strict Row-Level
              Security isolating every user&apos;s rides.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
