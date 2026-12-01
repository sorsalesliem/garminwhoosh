"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Eye, EyeOff, Loader2, Watch } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { GarminWhooshLogo } from "@/components/Logo";

const SLIDES = [
  {
    eyebrow: "GARMINWHOOSH",
    title: "One sync. Every ride.",
    body: "Connect MyWhoosh and Garmin Connect once — every indoor ride flows automatically into your training log.",
  },
  {
    eyebrow: "DEVICE PROFILES",
    title: "Your Garmin. Your metrics.",
    body: "Choose from 100+ Garmin Edge computers and watches so every activity arrives cleanly formatted.",
  },
  {
    eyebrow: "INSTANT TRIGGER",
    title: "Zero waiting after rides.",
    body: "Sync automatically via Strava webhook, manually from the dashboard, or straight from your Garmin watch.",
  },
  {
    eyebrow: "PRIVATE & SECURE",
    title: "Built for peace of mind.",
    body: "Full Garmin 2FA support with encrypted session storage and complete control over your ride history.",
  },
];

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialMode = searchParams.get("mode") === "signup" ? "signup" : "signin";

  const [mode, setMode] = useState<"signin" | "signup" | "reset">(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [activeSlide, setActiveSlide] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDES.length);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    const supabase = createClient();

    try {
      if (mode === "reset") {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/auth/callback`,
        });
        if (resetErr) throw resetErr;
        setMessage("Password reset link sent! Check your email inbox.");
      } else if (mode === "signup") {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (signUpErr) throw signUpErr;
        if (data.session) {
          router.push("/dashboard");
          router.refresh();
        } else {
          setMessage(
            "Account created! Check your email for a confirmation link, then sign in."
          );
        }
      } else {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signInErr) throw signInErr;
        router.push("/dashboard");
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  }

  const slide = SLIDES[activeSlide];

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#eef1f5] px-4 py-10">
      <div className="grid w-full max-w-[920px] overflow-hidden rounded-[26px] bg-white shadow-[0_24px_70px_-20px_rgba(15,23,42,0.28)] md:grid-cols-2">
        {/* Left Dark Showcase Panel */}
        <div className="relative flex min-h-[420px] flex-col justify-between overflow-hidden bg-[#0a0f14] p-9 text-white md:min-h-[580px] md:p-11">
          {/* Ambient radial glows */}
          <div className="pointer-events-none absolute -right-12 -top-12 h-72 w-72 rounded-full bg-emerald-400/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-16 -left-12 h-64 w-64 rounded-full bg-cyan-400/15 blur-3xl" />
          {/* Subtle decorative ring */}
          <div className="pointer-events-none absolute -bottom-24 right-[-48px] h-56 w-56 rounded-full border border-white/[0.07]" />

          {/* Top Brand */}
          <Link href="/" className="relative z-10 inline-flex items-center gap-2.5">
            <GarminWhooshLogo size={34} />
            <span className="text-lg font-bold tracking-tight text-white">
              GarminWhoosh
            </span>
          </Link>

          {/* Center Feature Copy */}
          <div className="relative z-10 my-10">
            <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-400/25 bg-emerald-400/10">
              <GarminWhooshLogo size={26} />
            </div>

            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
              {slide.eyebrow}
            </p>
            <h2 className="mt-2.5 text-3xl font-extrabold leading-tight tracking-tight text-white">
              {slide.title}
            </h2>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-slate-400">
              {slide.body}
            </p>
          </div>

          {/* Bottom 4-step Progress Bars */}
          <div className="relative z-10 grid grid-cols-4 gap-2">
            {SLIDES.map((_, idx) => (
              <button
                key={idx}
                type="button"
                aria-label={`Slide ${idx + 1}`}
                onClick={() => setActiveSlide(idx)}
                className={`h-1 rounded-full transition-all duration-300 ${
                  idx === activeSlide
                    ? "bg-gradient-to-r from-cyan-400 to-emerald-400"
                    : "bg-white/15 hover:bg-white/30"
                }`}
              />
            ))}
          </div>
        </div>

        {/* Right Crisp White Auth Panel */}
        <div className="flex flex-col justify-between bg-white p-9 text-slate-900 md:p-11">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700/80">
              {mode === "signin"
                ? "Welcome back"
                : mode === "signup"
                ? "Get started"
                : "Account recovery"}
            </p>
            <h1 className="mt-1.5 text-3xl font-extrabold tracking-tight text-slate-950">
              {mode === "signin"
                ? "Sign in"
                : mode === "signup"
                ? "Create account"
                : "Reset password"}
            </h1>
            <p className="mt-1.5 text-sm text-slate-500">
              {mode === "signin"
                ? "Enter your account details to continue to GarminWhoosh."
                : mode === "signup"
                ? "Create your GarminWhoosh account to start syncing rides."
                : "Enter your email and we will send you a reset link."}
            </p>

            <form onSubmit={handleSubmit} className="mt-7 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 transition focus:border-slate-900 focus:outline-none"
                />
              </div>

              {mode !== "reset" && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder-slate-400 transition focus:border-slate-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  {error}
                </div>
              )}

              {message && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                  {message}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0d1117] px-4 py-3 text-sm font-semibold text-emerald-400 transition hover:bg-slate-900 disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {mode === "signin"
                  ? "Sign in"
                  : mode === "signup"
                  ? "Create account"
                  : "Send reset link"}
              </button>
            </form>

            {/* Secondary links */}
            <div className="mt-5 space-y-3 text-xs text-slate-500">
              {mode === "signin" && (
                <div className="border-b border-slate-100 pb-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMode("reset");
                      setError(null);
                      setMessage(null);
                    }}
                    className="underline decoration-slate-300 underline-offset-2 hover:text-slate-800"
                  >
                    Forgot your password? Reset it
                  </button>
                </div>
              )}

              <div>
                {mode === "signin" ? (
                  <>
                    Do not have an account yet?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("signup");
                        setError(null);
                        setMessage(null);
                      }}
                      className="font-medium text-slate-800 underline decoration-slate-300 underline-offset-2 hover:text-slate-950"
                    >
                      Create account
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode("signin");
                        setError(null);
                        setMessage(null);
                      }}
                      className="font-medium text-slate-800 underline decoration-slate-300 underline-offset-2 hover:text-slate-950"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Watch App Card */}
          <div className="mt-7 flex items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-slate-50/70 px-3.5 py-3">
            <div className="flex items-center gap-3">
              <GarminWhooshLogo size={34} className="shrink-0" />
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Watch Companion
                </p>
                <p className="text-xs font-semibold text-slate-800">
                  Sync rides right from your Garmin
                </p>
              </div>
            </div>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0d1117] px-3 py-1.5 text-xs font-semibold text-emerald-400 transition hover:bg-slate-800"
            >
              <Watch className="h-3.5 w-3.5" />
              Explore
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#eef1f5] text-slate-500">
          Loading...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
