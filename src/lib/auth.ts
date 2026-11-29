import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { getEnv } from "./env";
import { createHmacSignature, verifyHmacSignature } from "./crypto";

export const SESSION_COOKIE_NAME = "lsp_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

// Simple in-memory login rate limiter (local single-user protection)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_RATE_LIMIT_KEYS = 256;
const DISALLOWED_PROD_PASSWORDS = new Set(["hubz-local-dev", "change-this-local-password"]);

export function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  for (const [existingKey, existingEntry] of loginAttempts.entries()) {
    if (existingEntry.resetAt < now) {
      loginAttempts.delete(existingKey);
    }
  }
  if (loginAttempts.size >= MAX_RATE_LIMIT_KEYS && !loginAttempts.has(key)) {
    const oldestKey = loginAttempts.keys().next().value;
    if (oldestKey !== undefined) loginAttempts.delete(oldestKey);
  }
  const entry = loginAttempts.get(key);
  if (!entry) {
    loginAttempts.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count += 1;
  return true;
}

export function resetLoginRateLimitForTests(): void {
  loginAttempts.clear();
}

export function verifyLocalPassword(candidate: string): boolean {
  const env = getEnv();
  const expected = env.APP_ACCESS_PASSWORD;
  if (env.NODE_ENV === "production" && DISALLOWED_PROD_PASSWORDS.has(expected)) {
    throw new Error("APP_ACCESS_PASSWORD must be changed from the default value in production.");
  }
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function createSessionToken(): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const nonce = crypto.randomBytes(12).toString("base64url");
  const payload = `local-admin.${exp}.${nonce}`;
  const sig = createHmacSignature(`session:${payload}`);
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [sub, expRaw, nonce, sig] = parts;
  if (sub !== "local-admin") return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  return verifyHmacSignature(`session:${sub}.${expRaw}.${nonce}`, sig);
}

export async function isAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export async function requirePageAuth(): Promise<void> {
  const ok = await isAuthenticated();
  if (!ok) {
    redirect("/login");
  }
}

export async function requireApiAuth(): Promise<NextResponse | null> {
  const ok = await isAuthenticated();
  if (!ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

export function getSessionCookieOptions() {
  const isHttps = getEnv().APP_URL.startsWith("https://");
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttps,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}
