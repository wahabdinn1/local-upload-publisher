import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createHmacSignature, verifyHmacSignature } from "@/lib/crypto";

export type OAuthFlowMode = "redirect" | "popup";

export function createSignedOAuthState(opts: {
  namespace: string;
  mode?: OAuthFlowMode;
  pkce?: { verifierBytes: number; challengeEncoding: "base64url" | "hex" };
}): {
  state: string;
  codeVerifier: string;
  codeChallenge: string;
  cookieValue: string;
} {
  const mode: OAuthFlowMode = opts.mode ?? "redirect";
  const state = crypto.randomBytes(24).toString("base64url");
  const issuedAt = Math.floor(Date.now() / 1000);

  if (opts.pkce) {
    const codeVerifier = crypto.randomBytes(opts.pkce.verifierBytes).toString("base64url");
    const codeChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier)
      .digest(opts.pkce.challengeEncoding);
    const raw = `${state}.${codeVerifier}.${issuedAt}.${mode}`;
    const sig = createHmacSignature(`${opts.namespace}:${raw}`);
    return {
      state,
      codeVerifier,
      codeChallenge,
      cookieValue: `${raw}.${sig}`,
    };
  }

  const raw = `${state}.${issuedAt}.${mode}`;
  const sig = createHmacSignature(`${opts.namespace}:${raw}`);
  return {
    state,
    codeVerifier: "",
    codeChallenge: "",
    cookieValue: `${raw}.${sig}`,
  };
}

export function readSignedOAuthMode(
  cookieValue: string | undefined,
  hasPkce: boolean
): OAuthFlowMode {
  if (!cookieValue) return "redirect";
  const parts = cookieValue.split(".");
  const expectedLen = hasPkce ? 5 : 4;
  const modeIdx = hasPkce ? 3 : 2;
  return parts.length === expectedLen && parts[modeIdx] === "popup" ? "popup" : "redirect";
}

export function verifySignedOAuthState(opts: {
  namespace: string;
  providerLabel: string;
  cookieValue: string | undefined;
  returnedState: string | null;
  hasPkce: boolean;
}): { ok: true; codeVerifier: string; mode: OAuthFlowMode } | { ok: false; reason: string } {
  const label = opts.providerLabel;
  if (!opts.cookieValue || !opts.returnedState) {
    return { ok: false, reason: `Missing ${label} OAuth state parameter or session cookie.` };
  }
  const parts = opts.cookieValue.split(".");
  const expectedLen = opts.hasPkce ? 5 : 4;
  if (parts.length !== expectedLen) {
    return { ok: false, reason: `Malformed ${label} OAuth state cookie.` };
  }

  const expectedState = parts[0];
  const codeVerifier = opts.hasPkce ? parts[1] : "";
  const issuedAtRaw = opts.hasPkce ? parts[2] : parts[1];
  const modeRaw = opts.hasPkce ? parts[3] : parts[2];
  const sig = opts.hasPkce ? parts[4] : parts[3];
  const mode: OAuthFlowMode = modeRaw === "popup" ? "popup" : "redirect";
  const raw = opts.hasPkce
    ? `${expectedState}.${codeVerifier}.${issuedAtRaw}.${modeRaw}`
    : `${expectedState}.${issuedAtRaw}.${modeRaw}`;

  if (!verifyHmacSignature(`${opts.namespace}:${raw}`, sig)) {
    return { ok: false, reason: `Invalid ${label} OAuth state signature.` };
  }

  const issuedAt = Number(issuedAtRaw);
  const ageSec = Math.floor(Date.now() / 1000) - issuedAt;
  if (!Number.isFinite(issuedAt) || ageSec < 0 || ageSec > 600) {
    return { ok: false, reason: `${label} OAuth state expired (10 minute limit). Please try again.` };
  }

  const a = Buffer.from(expectedState);
  const b = Buffer.from(opts.returnedState);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: `${label} OAuth state mismatch (possible CSRF).` };
  }

  return { ok: true, codeVerifier, mode };
}

export type OAuthPopupConfig = {
  appUrl: string;
  cookieName: string;
  platform: "youtube" | "meta" | "tiktok";
  title: string;
  successText: string;
  failureText: string;
};

export function renderOAuthPopupResponse(
  cfg: OAuthPopupConfig,
  payload: {
    ok: boolean;
    channel?: string;
    facebookCount?: number;
    instagramCount?: number;
    error?: string;
  }
): NextResponse {
  const targetOrigin = new URL(cfg.appUrl).origin;
  const serialized = JSON.stringify({
    type: "hubz-oauth-complete",
    platform: cfg.platform,
    ...payload,
  }).replace(/</g, "\\u003c");
  const safeOrigin = JSON.stringify(targetOrigin).replace(/</g, "\\u003c");
  const fallbackHref = payload.ok
    ? `${targetOrigin}/accounts?connected=${cfg.platform}`
    : `${targetOrigin}/accounts`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${cfg.title}</title>
  <style>
    body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #fbf4c4; color: #000; }
    .box { max-width: 360px; padding: 24px; background: #fff; border: 2px solid #000; border-radius: 5px; box-shadow: 4px 4px 0 #000; text-align: center; }
    a { display: inline-block; margin-top: 12px; padding: 8px 14px; background: #facc00; color: #000; border: 2px solid #000; border-radius: 5px; font-weight: 700; text-decoration: none; }
  </style>
</head>
<body>
  <div class="box">
    <p>${payload.ok ? cfg.successText : cfg.failureText}</p>
    <a href="${fallbackHref}">Return to Accounts</a>
  </div>
  <script>
    (function () {
      var data = ${serialized};
      var origin = ${safeOrigin};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, origin);
          window.close();
          return;
        }
      } catch (e) {}
      window.location.replace(${JSON.stringify(fallbackHref).replace(/</g, "\\u003c")});
    })();
  </script>
</body>
</html>`;

  const res = new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
  res.cookies.delete(cfg.cookieName);
  return res;
}

export function respondOAuthError(
  cfg: OAuthPopupConfig,
  mode: OAuthFlowMode,
  message: string
): NextResponse {
  const cleanMsg = message.slice(0, 220);
  if (mode === "popup") {
    return renderOAuthPopupResponse(cfg, { ok: false, error: cleanMsg });
  }
  const url = new URL("/accounts", cfg.appUrl);
  url.searchParams.set("error", cleanMsg);
  const res = NextResponse.redirect(url);
  res.cookies.delete(cfg.cookieName);
  return res;
}
