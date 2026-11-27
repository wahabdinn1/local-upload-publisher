import crypto from "node:crypto";
import { getEnv } from "./env";

function getAesKey(): Buffer {
  const raw = getEnv().TOKEN_ENCRYPTION_KEY_BASE64;
  if (!raw) {
    throw new Error("TOKEN_ENCRYPTION_KEY_BASE64 is required for token encryption");
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("TOKEN_ENCRYPTION_KEY_BASE64 must decode to exactly 32 bytes");
  }
  return key;
}

export function encryptSecret(plaintext: string): string {
  const key = getAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${authTag.toString("base64")}.${encrypted.toString("base64")}`;
}

export function decryptSecret(payload: string): string {
  const key = getAesKey();
  const parts = payload.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivB64, "base64")
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

function getSigningSecret(): string {
  const env = getEnv();
  return env.MEDIA_SIGNING_SECRET || env.TOKEN_ENCRYPTION_KEY_BASE64 || env.APP_ACCESS_PASSWORD;
}

export function createHmacSignature(message: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(message)
    .digest("base64url");
}

export function verifyHmacSignature(message: string, signature: string): boolean {
  const expected = createHmacSignature(message);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signMediaAsset(assetId: string, ttlSeconds?: number): {
  expires: number;
  signature: string;
} {
  const ttl = ttlSeconds ?? getEnv().MEDIA_URL_TTL_SECONDS;
  const expires = Math.floor(Date.now() / 1000) + ttl;
  const signature = createHmacSignature(`media:${assetId}:${expires}`);
  return { expires, signature };
}

export function verifySignedMediaAsset(
  assetId: string,
  expiresRaw: string | null,
  signature: string | null
): boolean {
  if (!expiresRaw || !signature) return false;
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) {
    return false;
  }
  return verifyHmacSignature(`media:${assetId}:${expires}`, signature);
}
