import path from "node:path";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  APP_ACCESS_PASSWORD: z.string().min(4).default("hubz-local-dev"),
  TZ: z.string().default("Asia/Jakarta"),
  DATABASE_URL: z.string().min(1).default("file:./data/social-publisher.db"),
  MEDIA_ROOT: z.string().min(1).default("./media"),
  HUBZ_PROJECTS_ROOT: z
    .string()
    .min(1)
    .default(
      "C:/Users/habdinn/Documents/hubz-video/projects,C:/Users/habdinn/Documents/hubz-video/claude-code-video-toolkit/projects"
    ),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(1024),
  TOKEN_ENCRYPTION_KEY_BASE64: z.string().default(""),
  MEDIA_SIGNING_SECRET: z.string().default(""),
  MEDIA_URL_TTL_SECONDS: z.coerce.number().int().positive().default(7200),
  ENABLE_SIGNED_MEDIA_SERVER: z
    .string()
    .transform((v) => v === "true")
    .default(false),
  SIGNED_MEDIA_PORT: z.coerce.number().int().positive().default(3001),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_REDIRECT_URI: z
    .string()
    .default("http://localhost:3000/api/oauth/google/callback"),
  META_APP_ID: z.string().optional().default(""),
  META_APP_SECRET: z.string().optional().default(""),
  META_GRAPH_API_VERSION: z.string().default("v22.0"),
  META_REDIRECT_URI: z
    .string()
    .default("http://localhost:3000/api/oauth/meta/callback"),
  TIKTOK_CLIENT_KEY: z.string().optional().default(""),
  TIKTOK_CLIENT_SECRET: z.string().optional().default(""),
  TIKTOK_REDIRECT_URI: z
    .string()
    .default("http://localhost:3000/api/oauth/tiktok/callback"),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = envSchema.parse(process.env);
  }
  return cachedEnv;
}

export function getMediaRoot(): string {
  return path.resolve(getEnv().MEDIA_ROOT);
}

export function getHubzProjectsRoots(): string[] {
  return getEnv()
    .HUBZ_PROJECTS_ROOT.split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => path.resolve(p));
}

export function getHubzProjectsRoot(): string {
  return getHubzProjectsRoots().join(", ");
}
