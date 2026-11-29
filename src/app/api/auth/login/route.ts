import { NextResponse } from "next/server";
import { z } from "zod";
import {
  checkLoginRateLimit,
  createSessionToken,
  getSessionCookieOptions,
  SESSION_COOKIE_NAME,
  verifyLocalPassword,
} from "@/lib/auth";

const loginSchema = z.object({
  password: z.string().min(1),
});

export async function POST(request: Request) {
  if (!checkLoginRateLimit("local-admin")) {
    return NextResponse.json(
      { error: "Too many login attempts. Please wait 1 minute." },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Password is required." }, { status: 400 });
  }

  let valid = false;
  try {
    valid = verifyLocalPassword(parsed.data.password);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Authentication is not configured." },
      { status: 503 }
    );
  }

  if (!valid) {
    return NextResponse.json({ error: "Invalid password." }, { status: 401 });
  }

  const token = createSessionToken();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions());
  return response;
}
