import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GarminWhoosh — Automatic MyWhoosh to Garmin Connect Sync",
  description:
    "Sync MyWhoosh indoor cycling activities to Garmin Connect automatically with native Garmin device profiles and clean ride telemetry.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#090d16] text-slate-100 antialiased selection:bg-cyan-500/30">
        {children}
      </body>
    </html>
  );
}
