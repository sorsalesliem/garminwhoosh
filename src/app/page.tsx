import Link from "next/link";
import { Cpu, ShieldCheck, ArrowRight, RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { GarminWhooshLogo } from "@/components/Logo";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_rgba(6,182,212,0.14),_transparent_55%)]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2.5">
          <GarminWhooshLogo size={36} className="rounded-xl shadow-lg shadow-cyan-500/20" />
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

      <main className="mx-auto max-w-6xl px-6 pb-24 pt-20">
        <div className="mx-auto max-w-3xl text-center">
          <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-6xl">
            MyWhoosh rides, seamlessly synced to{" "}
            <span className="bg-gradient-to-r from-cyan-400 to-emerald-400 bg-clip-text text-transparent">
              Garmin Connect
            </span>
          </h1>
          <p className="mt-6 text-lg leading-relaxed text-slate-400">
            Automatically sync every MyWhoosh indoor ride to Garmin Connect with your
            chosen Garmin device profile, normalized power and heart rate summaries,
            and clean activity data.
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
              Native Garmin Device Profiles
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Stamps every activity with your chosen Garmin Edge computer or watch,
              recomputes missing power and heart rate averages, and removes bogus
              indoor temperature readings.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
              <RefreshCw className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-semibold text-white">
              Instant Automatic Sync
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Trigger syncs automatically as soon as your ride finishes, push on demand
              from the web dashboard or your Garmin watch, or upload any{" "}
              <code className="text-emerald-300">.fit</code> file directly.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-violet-500/10 text-violet-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-semibold text-white">
              Encrypted &amp; MFA Ready
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Supports Garmin Connect multi-factor authentication with encrypted
              session persistence and full duplicate protection so every ride syncs
              cleanly once.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
