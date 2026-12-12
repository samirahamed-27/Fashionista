import OpenAI from "openai";
import { loadNebiusConfig, type NebiusConfig } from "../config/env.js";
import type { NebiusTelemetry } from "../types/wardrobe.js";

export type OpenAICompatibleClient = Pick<OpenAI, "chat" | "embeddings">;

export function createNebiusClient(config?: Partial<NebiusConfig>): {
  client: OpenAI;
  config: NebiusConfig;
} {
  const envConfig = loadNebiusConfig();
  const resolved: NebiusConfig = {
    ...envConfig,
    ...config,
  };

  const client = new OpenAI({
    baseURL: resolved.baseUrl,
    apiKey: resolved.apiKey,
  });

  return { client, config: resolved };
}

export function computeTelemetry(params: {
  model: string;
  startedAtMs: number;
  endedAtMs?: number;
  tokens?: number | null;
}): NebiusTelemetry {
  const ended = params.endedAtMs ?? performance.now();
  const latencyMs = Math.max(1, Math.round(ended - params.startedAtMs));
  const tokens = params.tokens;
  const tokensPerSec =
    typeof tokens === "number" && tokens > 0
      ? Number((tokens / (latencyMs / 1000)).toFixed(2))
      : null;

  return {
    model: params.model,
    latencyMs,
    tokensPerSec,
  };
}

/**
 * Extract JSON safely even if a model wraps output in markdown code fences.
 */
export function parseJsonContent(raw: string): unknown {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const jsonText = fencedMatch?.[1] ? fencedMatch[1].trim() : trimmed;
  return JSON.parse(jsonText);
}
