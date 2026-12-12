import crypto from "node:crypto";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ quiet: true });

const NebiusConfigSchema = z.object({
  baseUrl: z.string().url(),
  apiKey: z.string().min(1, "NEBIUS_API_KEY is required"),
  visionModelId: z.string().min(1, "NEBIUS_VISION_MODEL_ID is required"),
  modelId: z.string().min(1, "NEBIUS_MODEL_ID is required"),
  embedModelId: z.string().min(1, "NEBIUS_EMBED_MODEL_ID is required"),
  embedDims: z.coerce.number().int().positive(),
});

const DatabaseConfigSchema = z.object({
  databaseUrl: z.string().min(1, "DATABASE_URL is required"),
});

const StorageConfigSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("local"),
    localDir: z.string().min(1),
    publicBaseUrl: z.string().url(),
  }),
  z.object({
    provider: z.literal("supabase"),
    supabaseUrl: z.string().url(),
    serviceRoleKey: z.string().min(1),
    bucket: z.string().min(1),
  }),
  z.object({
    provider: z.literal("s3"),
    endpoint: z.string().url().optional(),
    region: z.string().min(1),
    bucket: z.string().min(1),
    accessKeyId: z.string().min(1),
    secretAccessKey: z.string().min(1),
    publicBaseUrl: z.string().url(),
  }),
]);

export type NebiusConfig = z.infer<typeof NebiusConfigSchema>;
export type DatabaseConfig = z.infer<typeof DatabaseConfigSchema>;
export type StorageConfig = z.infer<typeof StorageConfigSchema>;

export function loadNebiusConfig(env: NodeJS.ProcessEnv = process.env): NebiusConfig {
  return NebiusConfigSchema.parse({
    baseUrl: env.NEBIUS_BASE_URL,
    apiKey: env.NEBIUS_API_KEY,
    visionModelId: env.NEBIUS_VISION_MODEL_ID,
    modelId: env.NEBIUS_MODEL_ID,
    embedModelId: env.NEBIUS_EMBED_MODEL_ID,
    embedDims: env.NEBIUS_EMBED_DIMS,
  });
}

export function loadDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  return DatabaseConfigSchema.parse({
    databaseUrl: env.DATABASE_URL,
  });
}

export function loadStorageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const provider = (env.STORAGE_PROVIDER || "local").trim().toLowerCase();

  if (provider === "supabase") {
    return StorageConfigSchema.parse({
      provider: "supabase",
      supabaseUrl: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: env.SUPABASE_STORAGE_BUCKET || "closet-cutouts",
    });
  }

  if (provider === "s3") {
    return StorageConfigSchema.parse({
      provider: "s3",
      endpoint: env.S3_ENDPOINT || undefined,
      region: env.S3_REGION || "us-east-1",
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      publicBaseUrl: env.S3_PUBLIC_BASE_URL,
    });
  }

  const port = env.PORT || "3000";
  return StorageConfigSchema.parse({
    provider: "local",
    localDir: env.LOCAL_STORAGE_DIR || "./data/cutouts",
    publicBaseUrl: env.LOCAL_STORAGE_PUBLIC_URL || `http://localhost:${port}/cutouts`,
  });
}

/**
 * Derive an irreversible privacy-preserving user_hash: `u_` + 24 hex chars of HMAC-SHA256.
 * Never store raw phone numbers or email addresses in closet_items or public logs.
 */
export function hashUserId(
  rawSenderId: string,
  secret: string = process.env.HASH_SECRET || "dev-local-hash-secret-change-me",
): string {
  const normalized = String(rawSenderId || "anonymous").trim().toLowerCase();
  const hex = crypto.createHmac("sha256", secret).update(normalized).digest("hex");
  return `u_${hex.slice(0, 24)}`;
}

/**
 * Strip phone numbers and email addresses before storing text in conversation_turns or logs.
 */
export function redactPii(text: string): string {
  if (!text) return "";
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email-redacted]")
    .replace(/(?:\+?\d[\d\s().-]{6,}\d)/g, "[phone-redacted]");
}
