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
  const clientKey = request.headers.get("x-forwarded-for") ?? "localhost";
  if (!checkLoginRateLimit(clientKey)) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan login. Tunggu 1 menit." },
      { status: 429 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Password wajib diisi." }, { status: 400 });
  }

  if (!verifyLocalPassword(parsed.data.password)) {
    return NextResponse.json({ error: "Password salah." }, { status: 401 });
  }

  const token = createSessionToken();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions());
  return response;
}
