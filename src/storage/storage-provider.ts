import fs from "node:fs/promises";
import path from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { loadStorageConfig, type StorageConfig } from "../config/env.js";
import type { StorageProvider } from "../types/wardrobe.js";

function sanitizeStorageKey(key: string): string {
  const cleaned = key
    .replace(/^\/+/, "")
    .replace(/\.\.+/g, "")
    .replace(/[^a-zA-Z0-9._/-]/g, "_");
  if (!cleaned) {
    throw new Error("Invalid storage key");
  }
  return cleaned;
}

export class LocalStorageProvider implements StorageProvider {
  private readonly baseDir: string;
  private readonly publicBaseUrl: string;

  constructor(options: { baseDir: string; publicBaseUrl: string }) {
    this.baseDir = path.resolve(options.baseDir);
    this.publicBaseUrl = options.publicBaseUrl.replace(/\/+$/, "");
  }

  async uploadCutout(buffer: Buffer, key: string): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
    const targetPath = path.resolve(this.baseDir, safeKey);
    if (!targetPath.startsWith(this.baseDir + path.sep) && targetPath !== this.baseDir) {
      throw new Error("Storage key escapes base directory");
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer);
    return `${this.publicBaseUrl}/${safeKey}`;
  }
}

export class SupabaseStorageProvider implements StorageProvider {
  private readonly supabaseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly bucket: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    supabaseUrl: string;
    serviceRoleKey: string;
    bucket: string;
    fetchImpl?: typeof fetch;
  }) {
    this.supabaseUrl = options.supabaseUrl.replace(/\/+$/, "");
    this.serviceRoleKey = options.serviceRoleKey;
    this.bucket = options.bucket;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async uploadCutout(buffer: Buffer, key: string): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
    const uploadUrl = `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${safeKey}`;
    const res = await this.fetchImpl(uploadUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.serviceRoleKey}`,
        apikey: this.serviceRoleKey,
        "Content-Type": "image/png",
        "x-upsert": "true",
      },
      body: new Uint8Array(buffer),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Supabase storage upload failed (${res.status}): ${text}`);
    }

    return `${this.supabaseUrl}/storage/v1/object/public/${encodeURIComponent(this.bucket)}/${safeKey}`;
  }
}

export class S3StorageProvider implements StorageProvider {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string;

  constructor(options: {
    endpoint?: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    publicBaseUrl: string;
  }) {
    this.client = new S3Client({
      region: options.region,
      endpoint: options.endpoint,
      forcePathStyle: Boolean(options.endpoint),
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
    });
    this.bucket = options.bucket;
    this.publicBaseUrl = options.publicBaseUrl.replace(/\/+$/, "");
  }

  async uploadCutout(buffer: Buffer, key: string): Promise<string> {
    const safeKey = sanitizeStorageKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
        Body: buffer,
        ContentType: "image/png",
      }),
    );
    return `${this.publicBaseUrl}/${safeKey}`;
  }
}

export function createStorageProvider(config: StorageConfig = loadStorageConfig()): StorageProvider {
  if (config.provider === "supabase") {
    return new SupabaseStorageProvider({
      supabaseUrl: config.supabaseUrl,
      serviceRoleKey: config.serviceRoleKey,
      bucket: config.bucket,
    });
  }

  if (config.provider === "s3") {
    return new S3StorageProvider({
      endpoint: config.endpoint,
      region: config.region,
      bucket: config.bucket,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      publicBaseUrl: config.publicBaseUrl,
    });
  }

  return new LocalStorageProvider({
    baseDir: config.localDir,
    publicBaseUrl: config.publicBaseUrl,
  });
}
