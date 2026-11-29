import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  checkLoginRateLimit,
  createSessionToken,
  resetLoginRateLimitForTests,
  verifyLocalPassword,
  verifySessionToken,
} from "./auth";
import {
  decryptSecret,
  encryptSecret,
  signMediaAsset,
  verifySignedMediaAsset,
} from "./crypto";
import { resetEnvCacheForTests } from "./env";

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => void
) {
  const previous: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    previous[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCacheForTests();
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetEnvCacheForTests();
  }
}

test("encryptSecret and decryptSecret round-trip AES-256-GCM and reject tampering", () => {
  const keyB64 = crypto.randomBytes(32).toString("base64");
  withEnv({ TOKEN_ENCRYPTION_KEY_BASE64: keyB64 }, () => {
    const cipher = encryptSecret("oauth-refresh-token-123");
    assert.notEqual(cipher, "oauth-refresh-token-123");
    assert.equal(decryptSecret(cipher), "oauth-refresh-token-123");

    // Tampered ciphertext must fail authentication tag verification
    const parts = cipher.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
    assert.throws(() => decryptSecret(tampered));
  });
});

test("signMediaAsset binds kind and rejects expired or cross-kind signatures", () => {
  const secret = crypto.randomBytes(32).toString("base64");
  withEnv({ MEDIA_SIGNING_SECRET: secret }, () => {
    const coverSig = signMediaAsset("vid_123", 300, "cover");
    assert.equal(
      verifySignedMediaAsset("vid_123", String(coverSig.expires), coverSig.signature, "cover"),
      true
    );
    // Cover signature must NOT unlock raw video or ig-hd derivative
    assert.equal(
      verifySignedMediaAsset("vid_123", String(coverSig.expires), coverSig.signature, ""),
      false
    );
    assert.equal(
      verifySignedMediaAsset("vid_123", String(coverSig.expires), coverSig.signature, "ig-hd"),
      false
    );

    const expiredSig = signMediaAsset("vid_123", -10, "cover");
    assert.equal(
      verifySignedMediaAsset("vid_123", String(expiredSig.expires), expiredSig.signature, "cover"),
      false
    );
  });
});

test("session tokens verify valid cookies, reject tampering, and enforce production secrets", () => {
  const secret = crypto.randomBytes(32).toString("base64");
  withEnv({ MEDIA_SIGNING_SECRET: secret, NODE_ENV: "test" }, () => {
    const token = createSessionToken();
    assert.equal(verifySessionToken(token), true);
    assert.equal(verifySessionToken(`${token}x`), false);
    assert.equal(verifySessionToken(undefined), false);
  });

  withEnv({ MEDIA_SIGNING_SECRET: "", NODE_ENV: "production" }, () => {
    assert.throws(() => createSessionToken(), /MEDIA_SIGNING_SECRET is required/);
  });

  withEnv({ APP_ACCESS_PASSWORD: "hubz-local-dev", NODE_ENV: "production" }, () => {
    assert.throws(() => verifyLocalPassword("hubz-local-dev"), /APP_ACCESS_PASSWORD/);
  });
});

test("checkLoginRateLimit allows 10 attempts per window and blocks the 11th", () => {
  resetLoginRateLimitForTests();
  for (let i = 0; i < 10; i++) {
    assert.equal(checkLoginRateLimit("local-admin"), true);
  }
  assert.equal(checkLoginRateLimit("local-admin"), false);
  resetLoginRateLimitForTests();
});
