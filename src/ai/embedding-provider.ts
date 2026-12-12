import type { EmbeddingProvider, NebiusResult } from "../types/wardrobe.js";
import {
  computeTelemetry,
  createNebiusClient,
  type OpenAICompatibleClient,
} from "./nebius-client.js";

interface CachedVectorEntry {
  vector: number[];
  expiresAt: number;
}

export class NebiusEmbeddingProvider implements EmbeddingProvider {
  private readonly client: OpenAICompatibleClient;
  private readonly model: string;
  private readonly dimensions: number;
  private readonly cache = new Map<string, CachedVectorEntry>();
  private readonly cacheEnabled: boolean;
  private readonly cacheTtlMs: number;
  private readonly maxCacheSize: number;
  private readonly nowMs: () => number;

  constructor(options?: {
    client?: OpenAICompatibleClient;
    model?: string;
    dimensions?: number;
    cacheEnabled?: boolean;
    cacheTtlMs?: number;
    maxCacheSize?: number;
    nowMs?: () => number;
  }) {
    if (options?.client && options?.model && options?.dimensions) {
      this.client = options.client;
      this.model = options.model;
      this.dimensions = options.dimensions;
    } else {
      const { client, config } = createNebiusClient();
      this.client = options?.client ?? client;
      this.model = options?.model ?? config.embedModelId;
      this.dimensions = options?.dimensions ?? config.embedDims;
    }

    this.cacheEnabled = options?.cacheEnabled ?? true;
    this.cacheTtlMs = options?.cacheTtlMs ?? 15 * 60 * 1000;
    this.maxCacheSize = options?.maxCacheSize ?? 256;
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  private getCached(key: string): number[] | null {
    if (!this.cacheEnabled) return null;
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.nowMs()) {
      this.cache.delete(key);
      return null;
    }
    // Refresh insertion order for LRU eviction
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.vector;
  }

  private setCached(key: string, vector: number[]): void {
    if (!this.cacheEnabled || this.maxCacheSize <= 0) return;
    if (this.cache.size >= this.maxCacheSize) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      vector,
      expiresAt: this.nowMs() + this.cacheTtlMs,
    });
  }

  async embedText(text: string): Promise<NebiusResult<number[]>> {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new Error("Cannot embed empty text");
    }

    const cacheKey = `${this.model}:${this.dimensions}:${trimmed}`;
    const cached = this.getCached(cacheKey);
    if (cached) {
      return {
        data: cached,
        telemetry: {
          model: this.model,
          latencyMs: 1,
          tokensPerSec: null,
        },
      };
    }

    const startedAtMs = performance.now();
    const response = await this.client.embeddings.create({
      model: this.model,
      input: trimmed,
      dimensions: this.dimensions,
    });

    const vector = response.data[0]?.embedding;
    if (!vector || vector.length !== this.dimensions) {
      throw new Error(
        `Expected embedding of length ${this.dimensions}, received ${vector?.length ?? 0}`,
      );
    }

    this.setCached(cacheKey, vector);

    const telemetry = computeTelemetry({
      model: response.model || this.model,
      startedAtMs,
      tokens: response.usage?.total_tokens ?? null,
    });

    return {
      data: vector,
      telemetry,
    };
  }
}
