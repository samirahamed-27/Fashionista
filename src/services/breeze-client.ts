import { z } from "zod";
import { UserHashSchema } from "../types/wardrobe.js";

export const BreezeExternalContextSchema = z
  .object({
    recentTurns: z.array(z.string()).optional(),
    stylePreferences: z.array(z.string()).optional(),
    preferredCity: z.string().optional(),
    replyHint: z.string().optional(),
    draftReply: z.string().optional(),
  })
  .passthrough();

export type BreezeExternalContext = z.infer<typeof BreezeExternalContextSchema>;

export interface BreezeContextProvider {
  fetchContext(params: {
    userHash: string;
    text: string;
  }): Promise<BreezeExternalContext | null>;
}

/**
 * Read-only HTTP client for fetching optional user/thread context from Samir (breeze)'s API.
 * Never mutates breeze's data and falls back gracefully to null if unset, slow, or unreachable.
 */
export class BreezeContextClient implements BreezeContextProvider {
  private readonly baseUrl: string | null;
  private readonly apiKey: string | null;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    baseUrl?: string;
    apiKey?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    const rawUrl = (options?.baseUrl ?? process.env.BREEZE_API_URL ?? "").trim();
    this.baseUrl = rawUrl ? rawUrl.replace(/\/+$/, "") : null;
    const rawKey = (options?.apiKey ?? process.env.BREEZE_API_KEY ?? "").trim();
    this.apiKey = rawKey || null;
    this.timeoutMs = options?.timeoutMs ?? 2000;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl);
  }

  async fetchContext(params: {
    userHash: string;
    text: string;
  }): Promise<BreezeExternalContext | null> {
    if (!this.baseUrl) {
      return null;
    }

    const userHash = UserHashSchema.parse(params.userHash);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const url = `${this.baseUrl}/api/context?user_hash=${encodeURIComponent(
        userHash,
      )}&q=${encodeURIComponent(params.text.slice(0, 200))}`;

      const headers: Record<string, string> = {
        Accept: "application/json",
      };
      if (this.apiKey) {
        headers.Authorization = `Bearer ${this.apiKey}`;
      }

      const res = await this.fetchImpl(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });

      if (!res.ok) {
        return null;
      }

      const json = await res.json().catch(() => null);
      if (!json || typeof json !== "object") {
        return null;
      }

      const payload =
        "context" in json && json.context && typeof json.context === "object"
          ? json.context
          : json;

      const parsed = BreezeExternalContextSchema.safeParse(payload);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
