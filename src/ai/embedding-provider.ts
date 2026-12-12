import type { EmbeddingProvider, NebiusResult } from "../types/wardrobe.js";
import {
  computeTelemetry,
  createNebiusClient,
  type OpenAICompatibleClient,
} from "./nebius-client.js";

export class NebiusEmbeddingProvider implements EmbeddingProvider {
  private readonly client: OpenAICompatibleClient;
  private readonly model: string;
  private readonly dimensions: number;

  constructor(options?: {
    client?: OpenAICompatibleClient;
    model?: string;
    dimensions?: number;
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
  }

  async embedText(text: string): Promise<NebiusResult<number[]>> {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new Error("Cannot embed empty text");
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
