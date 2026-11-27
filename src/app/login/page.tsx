"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, ShieldCheck } from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const CHANNEL_CAPABILITIES = [
  {
    platform: "YOUTUBE",
    detail: "Native publishAt scheduling",
    spec: "Up to 180s Shorts",
  },
  {
    platform: "FACEBOOK",
    detail: "Native Reels & Page Video fallback",
    spec: "3–90s Reels / >90s Video",
  },
  {
    platform: "INSTAGRAM",
    detail: "Resumable binary upload (rupload)",
    spec: "3s–15m Reels",
  },
  {
    platform: "TIKTOK",
    detail: "Assisted Web Scheduler kit",
    spec: "1-click copy caption",
  },
];

export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Invalid password.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Could not reach the local server.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-dvh bg-background text-foreground grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      {/* Left: Bold Neobrutalist Studio Overview */}
      <section className="flex flex-col justify-between border-b-2 border-border px-6 py-8 lg:border-r-2 lg:border-b-0 lg:px-14 lg:py-12">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-base border-2 border-border bg-main text-main-foreground font-heading text-sm font-bold shadow-shadow">
              HP
            </div>
            <span className="font-heading text-base font-bold tracking-tight">
              Hubz Publisher
            </span>
          </div>
          <div className="lg:hidden">
            <ThemeToggle />
          </div>
        </div>

        <div className="my-12 space-y-6 max-w-xl">
          <div className="space-y-3">
            <h1 className="text-3xl font-bold tracking-tight text-foreground md:text-5xl leading-[1.08]">
              Batch video publishing for four social channels
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground max-w-[52ch]">
              Import generated video kits from your local folders, validate API duration and metadata rules automatically, and schedule posts in WIB without doing it one by one.
            </p>
          </div>

          <div className="neo-card divide-y-2 divide-border overflow-hidden">
            {CHANNEL_CAPABILITIES.map((row) => (
              <div
                key={row.platform}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="flex items-center gap-3">
                  <PlatformBadge platform={row.platform} />
                  <span className="text-xs font-medium text-muted-foreground">
                    {row.detail}
                  </span>
                </div>
                <span className="tabular-num font-mono text-xs font-bold text-foreground">
                  {row.spec}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
          <span className="pill-neutral inline-flex items-center gap-1.5 rounded-base px-2.5 py-1">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Local SQLite WAL
          </span>
          <span className="pill-neutral rounded-base px-2.5 py-1">
            AES-256-GCM vault
          </span>
          <span className="pill-neutral rounded-base px-2.5 py-1">
            Asia/Jakarta (WIB)
          </span>
        </div>
      </section>

      {/* Right: Sign-In Card */}
      <section className="relative flex items-center justify-center bg-secondary-background px-6 py-12 lg:px-14">
        <div className="hidden lg:block absolute top-8 right-8">
          <ThemeToggle showLabel />
        </div>

        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-2">
            <h2 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight text-foreground">
              <Lock className="size-6 shrink-0 text-foreground" aria-hidden="true" />
              <span>Sign in to studio</span>
            </h2>
            <p className="text-sm text-muted-foreground">
              Enter the local password configured in{" "}
              <code className="rounded-base border border-border bg-background px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">
                APP_ACCESS_PASSWORD
              </code>
              .
            </p>
          </div>

          <form
            onSubmit={onSubmit}
            className="rounded-base border-2 border-border bg-background p-6 shadow-shadow space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="password" className="text-xs font-bold">
                Local password
              </Label>
              <Input
                id="password"
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                aria-invalid={Boolean(error)}
                required
              />
              <div className="min-h-[1.25rem]" role="alert" aria-live="polite">
                {error && (
                  <p className="pill-error inline-block rounded-base px-2 py-0.5 text-xs font-bold">
                    {error}
                  </p>
                )}
              </div>
            </div>

            <Button type="submit" disabled={loading} className="w-full cursor-pointer font-bold">
              {loading ? "Verifying…" : "Open studio portal"}
            </Button>
          </form>
        </div>
      </section>
    </main>
  );
}
