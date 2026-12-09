"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import { PlatformBadge } from "@/components/platform-badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const CHANNEL_CAPABILITIES = [
  {
    platform: "YOUTUBE",
    detail: "Shorts & long-form Video",
    spec: "Shorts <= 180s / Video",
  },
  {
    platform: "FACEBOOK",
    detail: "Reels & long-form Page Video",
    spec: "3 to 90s Reels / >90s Video",
  },
  {
    platform: "INSTAGRAM",
    detail: "Direct Instagram Reels upload",
    spec: "3s to 180s Reels",
  },
  {
    platform: "TIKTOK",
    detail: "Direct Post & Inbox Drafts",
    spec: "3s to 180s vertical",
  },
];

export function LoginForm({ nextPath = "/" }: { nextPath?: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Invalid password.");
        return;
      }
      router.push(nextPath);
      router.refresh();
    } catch {
      setError("Could not reach the local server.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-dvh bg-background text-foreground grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      {/* Sign-In Card: first on mobile, right column on desktop */}
      <section className="order-first lg:order-last relative flex items-center justify-center border-b-2 border-border bg-secondary-background px-6 py-10 lg:border-b-0 lg:px-14 lg:py-12">
        <div className="absolute top-6 right-6 lg:top-8 lg:right-8">
          <ThemeToggle showLabel />
        </div>

        <div className="w-full max-w-sm space-y-6 pt-8 lg:pt-0">
          <div className="flex items-center gap-3 lg:hidden">
            <div className="flex size-9 items-center justify-center rounded-base border-2 border-border bg-main text-main-foreground font-heading text-sm font-bold shadow-shadow">
              HP
            </div>
            <span className="font-heading text-base font-bold tracking-tight">
              Hubz Publisher
            </span>
          </div>

          <div className="space-y-2">
            <h2 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight text-foreground">
              <Lock className="size-6 shrink-0 text-foreground" aria-hidden="true" />
              <span>Sign in to studio</span>
            </h2>
            <p className="text-sm text-muted-foreground">
              Enter your local studio password to access your publishing workspace.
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
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoFocus
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={loading}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? "login-error" : undefined}
                  className="pr-10"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-base p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <div id="login-error" className="min-h-[1.25rem]" role="alert" aria-live="polite">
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

      {/* Studio Overview: left column on desktop, below form on mobile */}
      <section className="order-last lg:order-first flex flex-col justify-between px-6 py-8 lg:border-r-2 lg:border-border lg:px-14 lg:py-12">
        <div className="hidden lg:flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-base border-2 border-border bg-main text-main-foreground font-heading text-sm font-bold shadow-shadow">
            HP
          </div>
          <span className="font-heading text-base font-bold tracking-tight">
            Hubz Publisher
          </span>
        </div>

        <div className="my-6 lg:my-12 space-y-6 max-w-xl">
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
            Local-first storage
          </span>
          <span className="pill-neutral rounded-base px-2.5 py-1">
            Encrypted credentials
          </span>
          <span className="pill-neutral rounded-base px-2.5 py-1">
            Asia/Jakarta (WIB)
          </span>
        </div>
      </section>
    </main>
  );
}
