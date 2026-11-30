import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import DashboardClient from "@/components/DashboardClient";
import type { Activity, Connection, Profile, SyncLog } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // Ensure profile exists for the signed-in user
  let { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  if (!profile) {
    const { data: created } = await supabase
      .from("profiles")
      .insert({
        id: user.id,
        email: user.email,
        display_name: user.email?.split("@")[0] ?? "Cyclist",
      })
      .select("*")
      .single();
    profile = created;
  }

  const [{ data: connections }, { data: activities }, { data: syncLogs }] =
    await Promise.all([
      supabase.from("connections").select("*").eq("user_id", user.id),
      supabase
        .from("activities")
        .select("*")
        .eq("user_id", user.id)
        .order("started_at", { ascending: false, nullsFirst: false })
        .limit(50),
      supabase
        .from("sync_logs")
        .select("*")
        .eq("user_id", user.id)
        .order("started_at", { ascending: false })
        .limit(20),
    ]);

  return (
    <DashboardClient
      userEmail={user.email ?? ""}
      userId={user.id}
      initialProfile={profile as Profile}
      initialConnections={(connections ?? []) as Connection[]}
      initialActivities={(activities ?? []) as Activity[]}
      initialSyncLogs={(syncLogs ?? []) as SyncLog[]}
    />
  );
}
