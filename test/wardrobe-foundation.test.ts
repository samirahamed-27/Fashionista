import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import sharp from "sharp";
import { NebiusEmbeddingProvider } from "../src/ai/embedding-provider.js";
import type { OpenAICompatibleClient } from "../src/ai/nebius-client.js";
import { NebiusOutfitCritic } from "../src/ai/outfit-critic.js";
import { NebiusOutfitPlanner } from "../src/ai/outfit-planner.js";
import {
  NebiusVisionTagger,
  buildCanonicalSearchText,
} from "../src/ai/vision-tagger.js";
import {
  BrainBodySchema,
  MAX_IMAGE_BASE64_LENGTH,
  createWardrobeApp,
} from "../src/api/app.js";
import { hashUserId, loadNebiusConfig, redactPii } from "../src/config/env.js";
import { buildCandidateItemsQuery } from "../src/db/closet-repository.js";
import {
  SharpCutoutProcessor,
  computeCropBox,
} from "../src/media/cutout-processor.js";
import { ingestClosetPhoto } from "../src/pipeline/ingest-closet-photo.js";
import {
  buildEnrichedBreezeReply,
  createFeatureSafeBreezeAdapter,
} from "../src/services/breeze-bridge.js";
import {
  BreezeContextClient,
  type BreezeExternalContext,
} from "../src/services/breeze-client.js";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  SharpOutfitCardComposer,
} from "../src/services/outfit-card.js";
import { StripePassService } from "../src/services/stripe.js";
import { StylistEnrichmentService } from "../src/services/stylist-enrichment.js";
import { handleStylistMessage } from "../src/services/stylist-turn.js";
import {
  OpenMeteoWeatherProvider,
  detectTripIntent,
  extractOccasionAndCity,
} from "../src/services/weather.js";
import { LocalStorageProvider } from "../src/storage/storage-provider.js";
import {
  HERO_CATEGORIES,
  VisionDetectionOutputSchema,
  type CandidateClosetItem,
  type CandidateItemQuery,
  type ClosetItemRecord,
  type ClosetRepository,
  type NewClosetItem,
  type NewOutfitLog,
  type NewTripCapsule,
  type OutfitLogRecord,
  type ProPassRecord,
  type TripCapsuleRecord,
  type UpdateOutfitSwapInput,
} from "../src/types/wardrobe.js";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

function makeDeterministicVector(seed: number, dims = 1536): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[seed % dims] = 1;
  vec[(seed + 7) % dims] = 0.5;
  return vec;
}

function cosineDistance(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 1;
  return 1 - dot / denom;
}

class InMemoryClosetRepository implements ClosetRepository {
  public items: ClosetItemRecord[] = [];
  public outfitLogs: OutfitLogRecord[] = [];
  public tripCapsules: TripCapsuleRecord[] = [];
  public proPasses: ProPassRecord[] = [];
  private seq = 1;

  async insertItemsTransactionally(items: NewClosetItem[]): Promise<ClosetItemRecord[]> {
    const staged: ClosetItemRecord[] = items.map((item) => {
      const n = String(this.seq++).padStart(12, "0");
      return {
        ...item,
        id: `00000000-0000-4000-8000-${n}`,
        wearCount: 0,
        lastWornAt: null,
        createdAt: new Date(),
      };
    });
    this.items.push(...staged);
    return staged;
  }

  async findCandidateItems(query: CandidateItemQuery): Promise<CandidateClosetItem[]> {
    const now = Date.now();
    const filtered = this.items.filter((item) => {
      if (item.userHash !== query.userHash) return false;
      if (query.formalityRange) {
        const [minF, maxF] = query.formalityRange;
        if (item.formality < minF || item.formality > maxF) return false;
      }
      if (query.weatherTag) {
        if (!item.weatherTags.includes(query.weatherTag.toLowerCase())) return false;
      }
      if (query.excludeRecentlyWornDays && item.lastWornAt) {
        const cutoff = now - query.excludeRecentlyWornDays * 86_400_000;
        if (item.lastWornAt.getTime() >= cutoff) return false;
      }
      if (
        query.heroCooldownDays &&
        (HERO_CATEGORIES as readonly string[]).includes(item.category) &&
        item.lastWornAt
      ) {
        const cutoff = now - query.heroCooldownDays * 86_400_000;
        if (item.lastWornAt.getTime() >= cutoff) return false;
      }
      return true;
    });

    const ranked = filtered
      .map((item) => {
        const dist = cosineDistance(item.embedding, query.occasionEmbedding);
        const isBottomOrShoe = item.category === "bottom" || item.category === "shoes";
        const recentPenalty =
          isBottomOrShoe &&
          item.lastWornAt &&
          item.lastWornAt.getTime() >= now - 7 * 86_400_000
            ? 0.12
            : 0;
        const wearPenalty = isBottomOrShoe
          ? Math.min(item.wearCount, 20) * 0.02
          : 0;
        return {
          item: { ...item, distance: dist },
          score: dist + wearPenalty + recentPenalty,
        };
      })
      .sort((a, b) => {
        if (a.score !== b.score) return a.score - b.score;
        const aWorn = a.item.lastWornAt ? a.item.lastWornAt.getTime() : -1;
        const bWorn = b.item.lastWornAt ? b.item.lastWornAt.getTime() : -1;
        if (aWorn !== bWorn) return aWorn - bWorn;
        return a.item.wearCount - b.item.wearCount;
      });

    return ranked.slice(0, query.limit ?? 20).map((r) => r.item);
  }

  async logOutfit(log: NewOutfitLog): Promise<OutfitLogRecord> {
    const record: OutfitLogRecord = {
      id: `11111111-1111-4000-8000-${String(this.outfitLogs.length + 1).padStart(12, "0")}`,
      userHash: log.userHash,
      occasionText: log.occasionText,
      weatherContext: log.weatherContext ?? {},
      itemIds: log.itemIds,
      selectedItems: log.selectedItems ?? [],
      swapOptions: log.swapOptions ?? [],
      cardImageUrl: log.cardImageUrl ?? null,
      accepted: log.accepted ?? null,
      createdAt: new Date(),
    };
    this.outfitLogs.push(record);
    return record;
  }

  async getLatestOutfitLog(userHash: string): Promise<OutfitLogRecord | null> {
    const matches = this.outfitLogs.filter((l) => l.userHash === userHash);
    return matches[matches.length - 1] ?? null;
  }

  async updateOutfitLogSwap(input: UpdateOutfitSwapInput): Promise<OutfitLogRecord> {
    const log = this.outfitLogs.find(
      (l) => l.id === input.outfitLogId && l.userHash === input.userHash,
    );
    if (!log) throw new Error("Outfit log not found");
    log.itemIds = input.itemIds;
    log.selectedItems = input.selectedItems;
    log.swapOptions = input.swapOptions;
    log.cardImageUrl = input.cardImageUrl;
    return log;
  }

  async updateOutfitCardUrl(
    outfitLogId: string,
    userHash: string,
    cardImageUrl: string,
  ): Promise<void> {
    const log = this.outfitLogs.find(
      (l) => l.id === outfitLogId && l.userHash === userHash,
    );
    if (log) log.cardImageUrl = cardImageUrl;
  }

  async markOutfitWorn(params: {
    outfitLogId: string;
    userHash: string;
    itemIds: string[];
  }): Promise<void> {
    const log = this.outfitLogs.find(
      (l) => l.id === params.outfitLogId && l.userHash === params.userHash,
    );
    if (log) log.accepted = true;
    const now = new Date();
    for (const item of this.items) {
      if (item.userHash === params.userHash && params.itemIds.includes(item.id)) {
        item.wearCount += 1;
        item.lastWornAt = now;
      }
    }
  }

  async markOutfitSkipped(params: {
    outfitLogId: string;
    userHash: string;
  }): Promise<void> {
    const log = this.outfitLogs.find(
      (l) => l.id === params.outfitLogId && l.userHash === params.userHash,
    );
    if (log) log.accepted = false;
  }

  async getItemsByIds(userHash: string, itemIds: string[]): Promise<ClosetItemRecord[]> {
    return this.items.filter(
      (item) => item.userHash === userHash && itemIds.includes(item.id),
    );
  }

  async findItemsBySourceUrl(
    userHash: string,
    sourceImageUrl: string,
  ): Promise<ClosetItemRecord[]> {
    return this.items.filter(
      (item) => item.userHash === userHash && item.sourceImageUrl === sourceImageUrl,
    );
  }

  async getAllUserItems(userHash: string): Promise<ClosetItemRecord[]> {
    return this.items.filter((item) => item.userHash === userHash);
  }

  async logTripCapsule(capsule: NewTripCapsule): Promise<TripCapsuleRecord> {
    const record: TripCapsuleRecord = {
      ...capsule,
      id: `22222222-2222-4000-8000-${String(this.tripCapsules.length + 1).padStart(12, "0")}`,
      createdAt: new Date(),
    };
    this.tripCapsules.push(record);
    return record;
  }

  async updateTripCapsuleCardUrl(
    capsuleId: string,
    userHash: string,
    cardImageUrl: string,
  ): Promise<void> {
    const found = this.tripCapsules.find(
      (c) => c.id === capsuleId && c.userHash === userHash,
    );
    if (found) found.cardImageUrl = cardImageUrl;
  }

  async recordProPass(params: {
    userHash: string;
    stripeSessionId: string;
    amountCents: number;
  }): Promise<ProPassRecord> {
    const existing = this.proPasses.find(
      (p) => p.stripeSessionId === params.stripeSessionId,
    );
    if (existing) return existing;
    const record: ProPassRecord = {
      id: `33333333-3333-4000-8000-${String(this.proPasses.length + 1).padStart(12, "0")}`,
      userHash: params.userHash,
      stripeSessionId: params.stripeSessionId,
      amountCents: params.amountCents,
      createdAt: new Date(),
    };
    this.proPasses.push(record);
    return record;
  }

  async hasProPass(userHash: string): Promise<boolean> {
    return this.proPasses.some((p) => p.userHash === userHash);
  }
}

async function createSyntheticOutfitPng(): Promise<Buffer> {
  const svg = `
    <svg width="400" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="400" height="600" fill="#eeeeee"/>
      <rect x="80" y="40" width="240" height="220" fill="#1e40af"/>
      <rect x="100" y="290" width="200" height="210" fill="#1f2937"/>
      <rect x="110" y="515" width="180" height="65" fill="#f9fafb"/>
    </svg>
  `;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function createTransparentGarmentPng(color: string): Promise<Buffer> {
  const svg = `
    <svg width="240" height="280" xmlns="http://www.w3.org/2000/svg">
      <rect x="30" y="20" width="180" height="240" rx="28" fill="${color}"/>
    </svg>
  `;
  return sharp(Buffer.from(svg)).ensureAlpha().png().toBuffer();
}

describe("Fashionista Core Wardrobe & Vector Foundation", () => {
  it("hashes sender IDs into u_<24hex>, redacts PII, and requires Nebius env vars without hardcoded models", () => {
    const hashA = hashUserId("+14155550199", "secret-1");
    const hashB = hashUserId("  +14155550199 ", "secret-1");
    assert.match(hashA, /^u_[0-9a-f]{24}$/);
    assert.equal(hashA, hashB);

    const redacted = redactPii("Reach me at +1 415-555-0199 or test@fashionista.ai");
    assert.doesNotMatch(redacted, /415-555-0199/);
    assert.doesNotMatch(redacted, /test@fashionista\.ai/);

    assert.throws(
      () =>
        loadNebiusConfig({
          NEBIUS_BASE_URL: "https://api.tokenfactory.nebius.com/v1",
          NEBIUS_API_KEY: "test-key",
        }),
      /NEBIUS_VISION_MODEL_ID|Required|Invalid/i,
    );
  });

  it("validates multi-item VLM JSON with Zod and rejects malformed items or inverted bboxes", () => {
    const valid = VisionDetectionOutputSchema.parse({
      items: [
        {
          category: "top",
          sub_type: "oxford button-down shirt",
          colors: ["white"],
          pattern: "solid",
          fabric: "cotton",
          formality: 3,
          weather_tags: ["mild", "warm"],
          style_tags: ["smart-casual", "classic"],
          bbox: [0.05, 0.2, 0.45, 0.8],
        },
        {
          category: "bottom",
          sub_type: "tailored chinos",
          colors: ["olive"],
          pattern: "solid",
          fabric: "cotton twill",
          formality: 3,
          weather_tags: ["mild", "cool"],
          style_tags: ["smart-casual"],
          bbox: [0.48, 0.24, 0.86, 0.76],
        },
      ],
    });
    assert.equal(valid.items.length, 2);

    assert.throws(() =>
      VisionDetectionOutputSchema.parse({
        items: [
          {
            category: "hat",
            sub_type: "cap",
            colors: ["black"],
            pattern: "solid",
            fabric: "cotton",
            formality: 2,
            weather_tags: ["warm"],
            style_tags: ["street"],
            bbox: [0.1, 0.1, 0.3, 0.3],
          },
        ],
      }),
    );

    assert.throws(() =>
      VisionDetectionOutputSchema.parse({
        items: [
          {
            category: "top",
            sub_type: "tee",
            colors: ["black"],
            pattern: "solid",
            fabric: "cotton",
            formality: 6,
            weather_tags: ["warm"],
            style_tags: ["casual"],
            bbox: [0.5, 0.1, 0.2, 0.8],
          },
        ],
      }),
    );
  });

  it("builds deterministic canonical search text from item metadata", () => {
    const text = buildCanonicalSearchText({
      category: "outerwear",
      sub_type: "single-breasted blazer",
      colors: ["Navy", "Gold buttons"],
      pattern: "Solid",
      fabric: "Wool blend",
      formality: 4,
      weather_tags: ["Cool", "Windy"],
      style_tags: ["Tailored", "Evening"],
    });

    assert.equal(
      text,
      "outerwear: single-breasted blazer | colors: navy, gold buttons | pattern: solid | fabric: wool blend | formality: 4/5 (business / cocktail) | weather: cool, windy | style: tailored, evening",
    );
  });

  it("clamps bbox pixel crops safely and creates transparent PNG cutouts in storage", async () => {
    const edgeBox = computeCropBox(400, 600, [0, 0, 1, 1], 0.1);
    assert.deepEqual(edgeBox, { left: 0, top: 0, width: 400, height: 600 });

    const tightBox = computeCropBox(400, 600, [0.98, 0.98, 1, 1], 0.05);
    assert.ok(tightBox.left >= 0 && tightBox.top >= 0);
    assert.ok(tightBox.left + tightBox.width <= 400);
    assert.ok(tightBox.top + tightBox.height <= 600);
    assert.ok(tightBox.width >= 1 && tightBox.height >= 1);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-cutouts-"));
    tempDirs.push(tmpDir);

    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });
    const processor = new SharpCutoutProcessor({ storage });
    const img = await createSyntheticOutfitPng();

    const cutout = await processor.processGarmentCutout({
      imageBuffer: img,
      bbox: [0.04, 0.15, 0.45, 0.85],
      key: "u_test/shirt.png",
    });

    assert.equal(cutout.cutoutUrl, "http://localhost:3000/cutouts/u_test/shirt.png");
    const meta = await sharp(cutout.cutoutBuffer).metadata();
    assert.equal(meta.format, "png");
    assert.equal(meta.channels, 4);

    const savedBytes = await fs.readFile(path.join(tmpDir, "u_test/shirt.png"));
    assert.ok(savedBytes.length > 0);
  });

  it("generates parameterized hybrid pgvector + metadata SQL with 48h hero cooldown and freshness ranking", () => {
    const userHash = hashUserId("+15551234567", "test-secret");
    const vec = makeDeterministicVector(3, 1536);

    const built = buildCandidateItemsQuery({
      userHash,
      occasionEmbedding: vec,
      formalityRange: [3, 5],
      weatherTag: "cool",
      heroCooldownDays: 2,
      limit: 20,
    });

    assert.match(built.text, /WHERE user_hash = \$1/);
    assert.match(built.text, /formality BETWEEN \$3 AND \$4/);
    assert.match(built.text, /\$5 = ANY\(weather_tags\)/);
    assert.match(
      built.text,
      /category NOT IN \('top', 'dress', 'outerwear'\) OR last_worn_at IS NULL OR last_worn_at < now\(\) - \(\$6::int \* interval '1 day'\)/,
    );
    assert.match(built.text, /last_worn_at ASC NULLS FIRST/);
    assert.match(built.text, /wear_count ASC/);
    assert.match(built.text, /embedding <=> \$2::vector ASC/);
    assert.match(built.text, /LIMIT \$7/);
    assert.equal(built.values[0], userHash);
    assert.equal(built.values[2], 3);
    assert.equal(built.values[3], 5);
    assert.equal(built.values[4], "cool");
    assert.equal(built.values[5], 2);
    assert.equal(built.values[6], 20);
  });

  it("enforces hard 48h hero cooldown and graceful single-top fallback in OutfitPlanner", async () => {
    const repo = new InMemoryClosetRepository();
    const userHash = hashUserId("cooldown@example.com", "cd-secret");
    const vec = makeDeterministicVector(4, 1536);

    await repo.insertItemsTransactionally([
      {
        userHash,
        sourceImageUrl: "https://example.com/top1.png",
        cutoutImageUrl: "https://example.com/top1.png",
        category: "top",
        formality: 3,
        weatherTags: ["mild"],
        metadata: {
          sub_type: "white oxford shirt",
          colors: ["white"],
          pattern: "solid",
          fabric: "cotton",
          style_tags: ["smart"],
          bbox: [0.1, 0.1, 0.5, 0.8],
        },
        searchText: "top: white oxford shirt",
        embedding: vec,
      },
      {
        userHash,
        sourceImageUrl: "https://example.com/top2.png",
        cutoutImageUrl: "https://example.com/top2.png",
        category: "top",
        formality: 3,
        weatherTags: ["mild"],
        metadata: {
          sub_type: "olive knit polo",
          colors: ["olive"],
          pattern: "solid",
          fabric: "knit",
          style_tags: ["smart"],
          bbox: [0.1, 0.1, 0.5, 0.8],
        },
        searchText: "top: olive knit polo",
        embedding: vec,
      },
      {
        userHash,
        sourceImageUrl: "https://example.com/chinos.png",
        cutoutImageUrl: "https://example.com/chinos.png",
        category: "bottom",
        formality: 3,
        weatherTags: ["mild"],
        metadata: {
          sub_type: "navy chinos",
          colors: ["navy"],
          pattern: "solid",
          fabric: "twill",
          style_tags: ["smart"],
          bbox: [0.5, 0.2, 0.9, 0.8],
        },
        searchText: "bottom: navy chinos",
        embedding: vec,
      },
    ]);

    // Mark top1 as worn 12 hours ago
    const top1 = repo.items[0]!;
    const top2 = repo.items[1]!;
    const chinos = repo.items[2]!;
    top1.lastWornAt = new Date(Date.now() - 12 * 3600_000);
    top1.wearCount = 1;

    const seenCandidateTopIds: string[][] = [];
    const mockOpenAI = {
      chat: {
        completions: {
          create: async (params: { messages: Array<{ content: string }> }) => {
            const payload = JSON.parse(params.messages[1]!.content) as {
              candidatesByCategory: { top: Array<{ id: string }> };
            };
            const topIds = payload.candidatesByCategory.top.map((t) => t.id);
            seenCandidateTopIds.push(topIds);
            return {
              model: "mock-stylist",
              usage: { completion_tokens: 60 },
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      selectedIds: {
                        top: topIds[0] ?? null,
                        bottom: chinos.id,
                        dress: null,
                        shoes: null,
                        outerwear: null,
                        accessory: null,
                      },
                      suggestedLines: [
                        "Fresh knit polo pairs nicely with navy chinos.",
                        "Mild weather keeps it comfortable all evening.",
                      ],
                      swapOptions: [],
                      missingPiece: null,
                    }),
                  },
                },
              ],
            };
          },
        },
      },
      embeddings: {
        create: async () => ({
          model: "Qwen/Qwen3-Embedding-8B",
          usage: { total_tokens: 10 },
          data: [{ embedding: vec }],
        }),
      },
    } as unknown as OpenAICompatibleClient;

    const planner = new NebiusOutfitPlanner({
      client: mockOpenAI,
      model: "mock-stylist",
      embeddingProvider: new NebiusEmbeddingProvider({
        client: mockOpenAI,
        model: "Qwen/Qwen3-Embedding-8B",
        dimensions: 1536,
      }),
      closetRepository: repo,
      weatherProvider: {
        getWeatherContext: async (city) => ({
          city,
          tempC: 19,
          feelsLikeC: 19,
          precipProb: 0,
          conditionLabel: "Clear",
          weatherTag: "mild",
        }),
      },
    });

    // 1. With 2 tops (top1 worn yesterday, top2 unworn), top1 is excluded -> only top2 offered
    const r1 = await planner.recommendOutfit({
      userHash,
      occasionText: "dinner",
    });
    assert.deepEqual(seenCandidateTopIds[0], [top2.id]);
    assert.equal(r1.data.cooldownFallbackNote, null);

    // 2. Now remove top2 so user has ONLY 1 top total (and it was worn 12h ago) -> graceful fallback
    repo.items = repo.items.filter((i) => i.id !== top2.id);
    const r2 = await planner.recommendOutfit({
      userHash,
      occasionText: "dinner",
    });
    assert.deepEqual(seenCandidateTopIds[1], [top1.id]);
    assert.match(r2.data.cooldownFallbackNote ?? "", /Only 1 piece saved/i);
  });

  it("parses trip/city intents, caches Open-Meteo multi-day forecasts, and falls back gracefully on timeout", async () => {
    const parsed = extractOccasionAndCity(
      "rooftop drinks in San Francisco tomorrow",
      "New York",
    );
    assert.equal(parsed.city, "San Francisco");
    assert.equal(parsed.dateOffsetDays, 1);

    assert.equal(
      extractOccasionAndCity("going to dinner in Paris").city,
      "Paris",
    );
    assert.equal(
      extractOccasionAndCity("what should I wear to a friend's birthday in Austin").city,
      "Austin",
    );

    const trip1 = detectTripIntent("3-day work trip to London");
    assert.equal(trip1.isTrip, true);
    assert.equal(trip1.days, 3);
    assert.equal(trip1.city, "London");

    const trip2 = detectTripIntent("weekend in Goa");
    assert.equal(trip2.isTrip, true);
    assert.equal(trip2.days, 3);
    assert.equal(trip2.city, "Goa");

    const trip3 = detectTripIntent("5 days in Delhi");
    assert.equal(trip3.isTrip, true);
    assert.equal(trip3.days, 5);
    assert.equal(trip3.city, "Delhi");

    let fetchCount = 0;
    const provider = new OpenMeteoWeatherProvider({
      fetchImpl: async (url) => {
        fetchCount += 1;
        const u = String(url);
        if (u.includes("geocoding-api")) {
          return new Response(
            JSON.stringify({
              results: [{ name: "London", latitude: 51.5, longitude: -0.12 }],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            current: {
              temperature_2m: 14,
              apparent_temperature: 12,
              precipitation_probability: 60,
              weather_code: 61,
            },
            daily: {
              time: ["2026-12-13", "2026-12-14", "2026-12-15"],
              temperature_2m_min: [9, 8, 10],
              temperature_2m_max: [14, 13, 15],
              precipitation_probability_max: [70, 40, 20],
              weather_code: [61, 2, 1],
            },
          }),
          { status: 200 },
        );
      },
    });

    const forecast = await provider.getTripWeatherForecast("London", 3);
    assert.equal(forecast.city, "London");
    assert.equal(forecast.days, 3);
    assert.equal(forecast.minTempC, 8);
    assert.equal(forecast.maxTempC, 15);
    assert.equal(forecast.maxPrecipProb, 70);
    assert.ok(forecast.overallTags.includes("rain"));
    assert.equal(fetchCount, 2);

    // Timeout fallback returns safe forecast without throwing
    const slowProvider = new OpenMeteoWeatherProvider({
      timeoutMs: 15,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    });
    const fallback = await slowProvider.getTripWeatherForecast("London", 3);
    assert.equal(fallback.city, "London");
    assert.equal(fallback.days, 3);
    assert.equal(fallback.fallback, true);
  });

  it("composes crisp 1080x1350 flat-lay and Trip Capsule PNG cards from transparent cutouts", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-card-"));
    tempDirs.push(tmpDir);

    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });

    const shirtUrl = await storage.uploadCutout(
      await createTransparentGarmentPng("#1e3a8a"),
      "u_card/shirt.png",
    );
    const pantsUrl = await storage.uploadCutout(
      await createTransparentGarmentPng("#374151"),
      "u_card/pants.png",
    );
    const shoesUrl = await storage.uploadCutout(
      await createTransparentGarmentPng("#f3f4f6"),
      "u_card/shoes.png",
    );

    const composer = new SharpOutfitCardComposer({
      storage,
      localCutoutsDir: tmpDir,
      localPublicBaseUrl: "http://localhost:3000/cutouts",
    });

    const items = [
      {
        id: "00000000-0000-4000-8000-000000000001",
        category: "top" as const,
        sub_type: "navy linen shirt",
        colors: ["navy"],
        cutoutImageUrl: shirtUrl,
        sourceImageUrl: shirtUrl,
        formality: 3,
      },
      {
        id: "00000000-0000-4000-8000-000000000002",
        category: "bottom" as const,
        sub_type: "charcoal chinos",
        colors: ["charcoal"],
        cutoutImageUrl: pantsUrl,
        sourceImageUrl: pantsUrl,
        formality: 3,
      },
      {
        id: "00000000-0000-4000-8000-000000000003",
        category: "shoes" as const,
        sub_type: "white leather sneakers",
        colors: ["white"],
        cutoutImageUrl: shoesUrl,
        sourceImageUrl: shoesUrl,
        formality: 2,
      },
    ];

    const dailyCard = await composer.composeOutfitCard({
      userHash: "u_0123456789abcdef01234567",
      outfitLogId: "11111111-1111-4000-8000-000000000001",
      occasionText: "Rooftop Dinner",
      weatherContext: {
        city: "San Francisco",
        tempC: 17,
        conditionLabel: "Partly cloudy",
        weatherTag: "mild",
      },
      selectedItems: items,
      swapOptions: [
        {
          key: "1",
          slot: "shoes",
          itemId: "00000000-0000-4000-8000-000000000004",
          label: "brown suede loafers",
        },
      ],
    });

    const dailyMeta = await sharp(dailyCard.cardBuffer).metadata();
    assert.equal(dailyMeta.format, "png");
    assert.equal(dailyMeta.width, CARD_WIDTH);
    assert.equal(dailyMeta.height, CARD_HEIGHT);

    const capsuleCard = await composer.composeTripCapsuleCard({
      userHash: "u_0123456789abcdef01234567",
      capsuleId: "22222222-2222-4000-8000-000000000001",
      city: "London",
      days: 3,
      occasionText: "3-day work trip to London",
      forecast: {
        city: "London",
        days: 3,
        daily: [],
        overallTags: ["cold", "rain"],
        minTempC: 8,
        maxTempC: 14,
        maxPrecipProb: 70,
        summary: "London 8C-14C rain",
      },
      capsuleItems: items,
      dailyOutfits: [
        { day: 1, label: "Travel + Kickoff", itemIds: items.map((i) => i.id) },
        { day: 2, label: "Client Meetings", itemIds: items.map((i) => i.id) },
        { day: 3, label: "Wrap + Flight", itemIds: items.map((i) => i.id) },
      ],
    });

    const capsuleMeta = await sharp(capsuleCard.cardBuffer).metadata();
    assert.equal(capsuleMeta.format, "png");
    assert.equal(capsuleMeta.width, CARD_WIDTH);
    assert.equal(capsuleMeta.height, CARD_HEIGHT);
    assert.match(capsuleCard.cardImageUrl, /capsules\/u_0123456789abcdef01234567\//);
  });

  it("handles ingestion, Trip Packing via /api/brain, instant swap, 'wearing this' lock-in, and missingPiece", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-e2e-"));
    tempDirs.push(tmpDir);

    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });
    const cutoutProcessor = new SharpCutoutProcessor({ storage });
    const repo = new InMemoryClosetRepository();
    const userHash = hashUserId("alice@example.com", "e2e-secret");

    let embedCalls = 0;
    let plannerLlmCalls = 0;

    const mockOpenAI = {
      chat: {
        completions: {
          create: async (params: {
            model: string;
            response_format?: { json_schema?: { name?: string } };
          }) => {
            if (params.model === "mock-vision-model") {
              return {
                model: "mock-vision-model",
                usage: { completion_tokens: 230 },
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        items: [
                          {
                            category: "top",
                            sub_type: "navy linen button-down",
                            colors: ["navy"],
                            pattern: "solid",
                            fabric: "linen",
                            formality: 3,
                            weather_tags: ["mild", "warm"],
                            style_tags: ["smart-casual", "work"],
                            bbox: [0.05, 0.18, 0.35, 0.82],
                          },
                          {
                            category: "top",
                            sub_type: "ivory oxford shirt",
                            colors: ["ivory"],
                            pattern: "solid",
                            fabric: "cotton",
                            formality: 4,
                            weather_tags: ["mild", "cold"],
                            style_tags: ["work", "smart"],
                            bbox: [0.36, 0.18, 0.52, 0.82],
                          },
                          {
                            category: "bottom",
                            sub_type: "charcoal tailored trousers",
                            colors: ["charcoal"],
                            pattern: "solid",
                            fabric: "wool",
                            formality: 4,
                            weather_tags: ["mild", "cold", "rain"],
                            style_tags: ["smart-casual", "work"],
                            bbox: [0.53, 0.22, 0.72, 0.78],
                          },
                          {
                            category: "shoes",
                            sub_type: "white leather sneakers",
                            colors: ["white"],
                            pattern: "solid",
                            fabric: "leather",
                            formality: 2,
                            weather_tags: ["mild", "warm"],
                            style_tags: ["minimalist", "smart-casual"],
                            bbox: [0.73, 0.25, 0.85, 0.75],
                          },
                          {
                            category: "shoes",
                            sub_type: "brown suede loafers",
                            colors: ["brown"],
                            pattern: "solid",
                            fabric: "suede",
                            formality: 4,
                            weather_tags: ["mild", "warm"],
                            style_tags: ["dressy", "work"],
                            bbox: [0.86, 0.25, 0.98, 0.75],
                          },
                        ],
                      }),
                    },
                  },
                ],
              };
            }

            plannerLlmCalls += 1;
            const schemaName = params.response_format?.json_schema?.name;
            const top1 = repo.items.find((i) => i.metadata.sub_type.includes("navy"))!;
            const top2 = repo.items.find((i) => i.metadata.sub_type.includes("ivory"))!;
            const bottom = repo.items.find((i) => i.category === "bottom")!;
            const sneakers = repo.items.find((i) =>
              i.metadata.sub_type.includes("sneakers"),
            )!;
            const loafers = repo.items.find((i) =>
              i.metadata.sub_type.includes("loafers"),
            )!;

            if (schemaName === "trip_capsule_plan") {
              return {
                model: "mock-stylist-model",
                usage: { completion_tokens: 140 },
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        capsuleItemIds: [
                          top1.id,
                          top2.id,
                          bottom.id,
                          sneakers.id,
                          loafers.id,
                        ],
                        dailyOutfits: [
                          {
                            day: 1,
                            label: "Arrival & Dinner",
                            itemIds: [top1.id, bottom.id, sneakers.id],
                          },
                          {
                            day: 2,
                            label: "Client Workshop",
                            itemIds: [top2.id, bottom.id, loafers.id],
                          },
                          {
                            day: 3,
                            label: "Coffee & Flight",
                            itemIds: [top1.id, bottom.id, loafers.id],
                          },
                        ],
                        missingPiece: {
                          itemName: "packable waterproof trench coat",
                          reason: "London forecast shows 70% rain risk with no rain outer layer in your closet.",
                          styleMatchTip: "Stone or dark navy trench works with both your oxford shirt and trousers.",
                        },
                        packingTip: "Wear your loafers on the plane to save suitcase space.",
                      }),
                    },
                  },
                ],
              };
            }

            return {
              model: "mock-stylist-model",
              usage: { completion_tokens: 110 },
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      selectedIds: {
                        top: top1.id,
                        bottom: bottom.id,
                        shoes: sneakers.id,
                        outerwear: null,
                        dress: null,
                        accessory: null,
                      },
                      suggestedLines: [
                        "Navy linen meets charcoal trousers for 17C SF air.",
                        "White sneakers keep the silhouette sharp yet relaxed.",
                      ],
                      swapOptions: [
                        {
                          key: "1",
                          slot: "shoes",
                          itemId: loafers.id,
                          label: "brown suede loafers",
                        },
                      ],
                      missingPiece: {
                        itemName: "lightweight navy blazer",
                        reason: "Adds warmth and structure after sunset.",
                        styleMatchTip: "Pairs directly over the linen button-down.",
                      },
                    }),
                  },
                },
              ],
            };
          },
        },
      },
      embeddings: {
        create: async ({ input }: { input: string }) => {
          embedCalls += 1;
          const seed = typeof input === "string" ? input.length + embedCalls : embedCalls;
          return {
            model: "Qwen/Qwen3-Embedding-8B",
            usage: { total_tokens: 24 },
            data: [{ embedding: makeDeterministicVector(seed, 1536) }],
          };
        },
      },
    } as unknown as OpenAICompatibleClient;

    const mockWeather = {
      getWeatherContext: async (city: string) => ({
        city,
        tempC: 17,
        feelsLikeC: 16,
        precipProb: 5,
        conditionLabel: "Partly cloudy",
        weatherTag: "mild" as const,
      }),
      getTripWeatherForecast: async (city: string, days: number) => ({
        city,
        days,
        daily: [
          {
            day: 1,
            date: "2026-12-13",
            tempMinC: 9,
            tempMaxC: 14,
            precipProb: 70,
            conditionLabel: "Rain",
            weatherTag: "rain" as const,
          },
        ],
        overallTags: ["cold" as const, "rain" as const],
        minTempC: 9,
        maxTempC: 14,
        maxPrecipProb: 70,
        summary: `${city} (${days}d): 9°C–14°C, rain risk 70%`,
      }),
    };

    const visionTagger = new NebiusVisionTagger({
      client: mockOpenAI,
      model: "mock-vision-model",
    });
    const embeddingProvider = new NebiusEmbeddingProvider({
      client: mockOpenAI,
      model: "Qwen/Qwen3-Embedding-8B",
      dimensions: 1536,
    });
    const outfitPlanner = new NebiusOutfitPlanner({
      client: mockOpenAI,
      model: "mock-stylist-model",
      embeddingProvider,
      closetRepository: repo,
      weatherProvider: mockWeather,
      timeoutMs: 6000,
    });
    const outfitCardComposer = new SharpOutfitCardComposer({
      storage,
      localCutoutsDir: tmpDir,
      localPublicBaseUrl: "http://localhost:3000/cutouts",
    });

    const app = createWardrobeApp({
      visionTagger,
      cutoutProcessor,
      embeddingProvider,
      closetRepository: repo,
      outfitPlanner,
      outfitCardComposer,
      localCutoutsDir: tmpDir,
    });

    const png = await createSyntheticOutfitPng();
    const ingestRes = await app.request("/v1/wardrobe/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userHash,
        imageBase64: png.toString("base64"),
        mimeType: "image/png",
      }),
    });
    assert.equal(ingestRes.status, 201);
    assert.equal(repo.items.length, 5);

    // 1. Trip Packing mode via POST /api/brain (100% free, zero paywall)
    const tripRes = await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userHash,
        text: "3-day work trip to London",
      }),
    });
    assert.equal(tripRes.status, 200);
    const tripBody = (await tripRes.json()) as {
      ok: boolean;
      mode: string;
      city: string;
      days: number;
      cardImageUrl?: string;
      capsuleItems: unknown[];
      dailyOutfits: Array<{ day: number; itemIds: string[] }>;
      missingPiece: { itemName: string; reason: string; styleMatchTip: string } | null;
    };
    assert.equal(tripBody.ok, true);
    assert.equal(tripBody.mode, "trip_capsule");
    assert.equal(tripBody.city, "London");
    assert.equal(tripBody.days, 3);
    assert.equal(tripBody.capsuleItems.length, 5);
    assert.equal(tripBody.dailyOutfits.length, 3);
    assert.equal(tripBody.missingPiece?.itemName, "packable waterproof trench coat");
    assert.ok(tripBody.cardImageUrl?.endsWith(".png"));

    // 2. Daily outfit + instant swap + "wearing this" lock-in
    const turnDeps = {
      visionTagger,
      cutoutProcessor,
      embeddingProvider,
      closetRepository: repo,
      outfitPlanner,
      outfitCardComposer,
    };

    const callsBeforeDaily = plannerLlmCalls;
    const recTurn = await handleStylistMessage(
      { userHash, text: "dinner in San Francisco" },
      turnDeps,
    );
    assert.equal(plannerLlmCalls, callsBeforeDaily + 1);
    assert.equal(recTurn.telemetry.mode, "outfit_recommend");
    assert.ok(recTurn.mediaUrl?.endsWith(".png"));

    // Instant swap "1" uses zero LLM calls
    const swapTurn = await handleStylistMessage({ userHash, text: "1" }, turnDeps);
    assert.equal(plannerLlmCalls, callsBeforeDaily + 1);
    assert.equal(swapTurn.telemetry.mode, "instant_swap");
    assert.match(swapTurn.text, /Swapped to brown suede loafers/);

    // "wearing this" locks in outfit
    const wearTurn = await handleStylistMessage(
      { userHash, text: "wearing this" },
      turnDeps,
    );
    assert.equal(wearTurn.telemetry.mode, "wear_lock");
    assert.equal(repo.outfitLogs[0]?.accepted, true);
  });

  it("supports optional breeze bridge and non-blocking $1 Stripe pass + zero-key fallback", async () => {
    const unsetBreeze = new BreezeContextClient({ baseUrl: "" });
    assert.equal(unsetBreeze.isConfigured(), false);
    assert.equal(
      await unsetBreeze.fetchContext({
        userHash: "u_0123456789abcdef01234567",
        text: "dinner",
      }),
      null,
    );

    const liveBreeze = new BreezeContextClient({
      baseUrl: "https://breeze.example.internal",
      apiKey: "breeze_test_key",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            context: {
              preferredCity: "Seattle",
              stylePreferences: ["minimalist"],
            } satisfies BreezeExternalContext,
          }),
          { status: 200 },
        ),
    });

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-stripe-"));
    tempDirs.push(tmpDir);

    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });
    const cutoutProcessor = new SharpCutoutProcessor({ storage });
    const repo = new InMemoryClosetRepository();
    const userHash = hashUserId("+14155550101", "stripe-secret");

    const topCutout = await storage.uploadCutout(
      await createTransparentGarmentPng("#1e3a8a"),
      `${userHash}/top.png`,
    );
    await repo.insertItemsTransactionally([
      {
        userHash,
        sourceImageUrl: topCutout,
        cutoutImageUrl: topCutout,
        category: "top",
        formality: 3,
        weatherTags: ["mild", "rain"],
        metadata: {
          sub_type: "merino knit polo",
          colors: ["navy"],
          pattern: "solid",
          fabric: "merino wool",
          style_tags: ["minimalist"],
          bbox: [0.1, 0.1, 0.5, 0.9],
        },
        searchText: "top: merino knit polo",
        embedding: makeDeterministicVector(10, 1536),
      },
    ]);

    const mockOpenAI = {
      chat: {
        completions: {
          create: async () => ({
            model: "mock-stylist-model",
            usage: { completion_tokens: 70 },
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    selectedIds: {
                      top: repo.items[0]!.id,
                      bottom: null,
                      dress: null,
                      shoes: null,
                      outerwear: null,
                      accessory: null,
                    },
                    suggestedLines: [
                      "Merino polo fits Seattle's 15C drizzle nicely.",
                      "Minimalist drape keeps dinner effortless.",
                    ],
                    swapOptions: [],
                    missingPiece: null,
                  }),
                },
              },
            ],
          }),
        },
      },
      embeddings: {
        create: async () => ({
          model: "Qwen/Qwen3-Embedding-8B",
          usage: { total_tokens: 12 },
          data: [{ embedding: makeDeterministicVector(10, 1536) }],
        }),
      },
    } as unknown as OpenAICompatibleClient;

    const visionTagger = new NebiusVisionTagger({
      client: mockOpenAI,
      model: "mock-vision-model",
    });
    const embeddingProvider = new NebiusEmbeddingProvider({
      client: mockOpenAI,
      model: "Qwen/Qwen3-Embedding-8B",
      dimensions: 1536,
    });
    const outfitPlanner = new NebiusOutfitPlanner({
      client: mockOpenAI,
      model: "mock-stylist-model",
      embeddingProvider,
      closetRepository: repo,
      weatherProvider: {
        getWeatherContext: async (city) => ({
          city,
          tempC: 15,
          feelsLikeC: 14,
          precipProb: 55,
          conditionLabel: "Light drizzle",
          weatherTag: "rain",
        }),
      },
    });
    const outfitCardComposer = new SharpOutfitCardComposer({
      storage,
      localCutoutsDir: tmpDir,
      localPublicBaseUrl: "http://localhost:3000/cutouts",
    });

    // 1. With ZERO Stripe keys configured -> GET /, /api/brain, /api/stripe/checkout all work unblocked
    const noStripeApp = createWardrobeApp({
      visionTagger,
      cutoutProcessor,
      embeddingProvider,
      closetRepository: repo,
      outfitPlanner,
      outfitCardComposer,
      breezeClient: liveBreeze,
      stripeService: new StripePassService({ secretKey: "", webhookSecret: "" }),
      phoneE164: "+15550100000",
      localCutoutsDir: tmpDir,
    });

    const homeRes = await noStripeApp.request("/");
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /sms:\+15550100000\?&body=START/);
    assert.match(homeHtml, /\$1 Pro Closet Audit \/ Tip/);

    const freeBrainRes = await noStripeApp.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userHash, text: "dinner" }),
    });
    assert.equal(freeBrainRes.status, 200);

    const disabledCheckoutRes = await noStripeApp.request("/api/stripe/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userHash }),
    });
    assert.equal(disabledCheckoutRes.status, 200);
    const disabledBody = (await disabledCheckoutRes.json()) as {
      ok: boolean;
      enabled: boolean;
      reason: string;
    };
    assert.equal(disabledBody.enabled, false);
    assert.equal(disabledBody.reason, "stripe_not_configured");

    // 2. With Stripe configured (mocked) -> checkout + webhook verification + Pro Audit unlock
    const now = 1700000000;
    const stripeWebhookSecret = "whsec_test_stripe_secret";
    let checkoutBodySent = "";
    const stripeSvc = new StripePassService({
      secretKey: "sk_test_mock_key",
      webhookSecret: stripeWebhookSecret,
      appUrl: "https://fashionista.example",
      nowSeconds: () => now,
      fetchImpl: async (_url, init) => {
        checkoutBodySent = String(init?.body || "");
        return new Response(
          JSON.stringify({
            id: "cs_test_123",
            url: "https://checkout.stripe.com/pay/cs_test_123",
            amount_total: 100,
          }),
          { status: 200 },
        );
      },
    });

    const stripeApp = createWardrobeApp({
      visionTagger,
      cutoutProcessor,
      embeddingProvider,
      closetRepository: repo,
      outfitPlanner,
      outfitCardComposer,
      breezeClient: liveBreeze,
      stripeService: stripeSvc,
      localCutoutsDir: tmpDir,
    });

    const checkoutRes = await stripeApp.request("/api/stripe/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userHash }),
    });
    assert.equal(checkoutRes.status, 200);
    const checkoutData = (await checkoutRes.json()) as {
      enabled: boolean;
      sessionId: string;
      checkoutUrl: string;
      amountCents: number;
    };
    assert.equal(checkoutData.enabled, true);
    assert.equal(checkoutData.sessionId, "cs_test_123");
    assert.equal(checkoutData.amountCents, 100);
    assert.match(checkoutBodySent, /unit_amount%5D=100/);

    const eventBody = JSON.stringify({
      id: "evt_stripe_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_test_123",
          amount_total: 100,
          client_reference_id: userHash,
          metadata: { user_hash: userHash },
        },
      },
    });
    const sigHex = crypto
      .createHmac("sha256", stripeWebhookSecret)
      .update(`${now}.${eventBody}`)
      .digest("hex");

    const webhookRes = await stripeApp.request("/api/stripe/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": `t=${now},v1=${sigHex}`,
      },
      body: eventBody,
    });
    assert.equal(webhookRes.status, 200);
    assert.equal(await repo.hasProPass(userHash), true);

    const auditRes = await stripeApp.request(`/api/pro-audit?userHash=${userHash}`);
    assert.equal(auditRes.status, 200);
    const auditBody = (await auditRes.json()) as {
      unlocked: boolean;
      audit: { totalItems: number; topGaps: string[] };
    };
    assert.equal(auditBody.unlocked, true);
    assert.equal(auditBody.audit.totalItems, 1);
    assert.ok(auditBody.audit.topGaps.length > 0);

    // Bad webhook signature rejected
    const badWebhookRes = await stripeApp.request("/api/stripe/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "stripe-signature": `t=${now},v1=deadbeef`,
      },
      body: eventBody,
    });
    assert.equal(badWebhookRes.status, 401);

    // Breeze adapter still preserves breeze's reply verbatim
    const enrichmentSvc = new StylistEnrichmentService({
      visionTagger,
      cutoutProcessor,
      embeddingProvider,
      closetRepository: repo,
      outfitPlanner,
      outfitCardComposer,
      breezeClient: liveBreeze,
    });
    const adapter = createFeatureSafeBreezeAdapter({
      enabled: true,
      enrichFn: (args) => enrichmentSvc.enrichTurn(args),
    });
    const adapted = await adapter({
      userHash,
      inboundText: "dinner",
      generateBreezeReply: async () => ({
        reply: "Samir's custom reply text stays intact!",
      }),
    });
    assert.equal(adapted.replyText, "Samir's custom reply text stays intact!");
    assert.equal(adapted.parts[1]?.type, "media");

    const disabledEnvelope = buildEnrichedBreezeReply({
      breezeReplyText: "Fallback breeze reply",
      enrichment: null,
    });
    assert.equal(disabledEnvelope.parts.length, 1);
  });

  it("normalizes 0..1000 VLM bboxes and serves generated PNG cutouts via /cutouts/*", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-serve-"));
    tempDirs.push(tmpDir);

    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });

    const mockOpenAI = {
      chat: {
        completions: {
          create: async () => ({
            model: "mock-vision-1000",
            usage: { completion_tokens: 90 },
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    items: [
                      {
                        category: "top",
                        sub_type: "black turtleneck",
                        colors: ["black"],
                        pattern: "solid",
                        fabric: "wool",
                        formality: 3,
                        weather_tags: ["cold", "mild"],
                        style_tags: ["minimalist"],
                        bbox: [100, 200, 600, 800],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        },
      },
      embeddings: {
        create: async () => ({
          model: "Qwen/Qwen3-Embedding-8B",
          usage: { total_tokens: 10 },
          data: [{ embedding: makeDeterministicVector(1, 1536) }],
        }),
      },
    } as unknown as OpenAICompatibleClient;

    const tagger = new NebiusVisionTagger({
      client: mockOpenAI,
      model: "mock-vision-1000",
    });
    const png = await createSyntheticOutfitPng();
    const tagged = await tagger.detectGarments({ imageBuffer: png, mimeType: "image/png" });
    assert.deepEqual(tagged.data.items[0]!.bbox, [0.1, 0.2, 0.6, 0.8]);

    await storage.uploadCutout(png, "u_test/sample.png");
    const repo = new InMemoryClosetRepository();
    const app = createWardrobeApp({
      visionTagger: tagger,
      cutoutProcessor: new SharpCutoutProcessor({ storage }),
      embeddingProvider: new NebiusEmbeddingProvider({
        client: mockOpenAI,
        model: "Qwen/Qwen3-Embedding-8B",
        dimensions: 1536,
      }),
      closetRepository: repo,
      outfitPlanner: new NebiusOutfitPlanner({
        client: mockOpenAI,
        model: "mock-stylist",
        embeddingProvider: new NebiusEmbeddingProvider({
          client: mockOpenAI,
          model: "Qwen/Qwen3-Embedding-8B",
          dimensions: 1536,
        }),
        closetRepository: repo,
      }),
      localCutoutsDir: tmpDir,
    });

    const cutoutRes = await app.request("/cutouts/u_test/sample.png");
    assert.equal(cutoutRes.status, 200);
    assert.equal(cutoutRes.headers.get("content-type"), "image/png");
    const bytes = Buffer.from(await cutoutRes.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.format, "png");
  });

  it("caches repeated occasion embeddings, pre-resizes large cutouts, and deduplicates repeat photo uploads", async () => {
    let embedNetworkCalls = 0;
    let visionCalls = 0;
    const mockOpenAI = {
      chat: {
        completions: {
          create: async () => {
            visionCalls += 1;
            return {
              model: "mock-vision-fast",
              usage: { completion_tokens: 90 },
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      items: [
                        {
                          category: "top",
                          sub_type: "blue oxford shirt",
                          colors: ["blue"],
                          pattern: "solid",
                          fabric: "cotton",
                          formality: 3,
                          weather_tags: ["mild"],
                          style_tags: ["smart-casual"],
                          bbox: [0, 0, 1, 1],
                        },
                      ],
                    }),
                  },
                },
              ],
            };
          },
        },
      },
      embeddings: {
        create: async () => {
          embedNetworkCalls += 1;
          return {
            model: "Qwen/Qwen3-Embedding-8B",
            usage: { total_tokens: 12 },
            data: [{ embedding: makeDeterministicVector(embedNetworkCalls, 1536) }],
          };
        },
      },
    } as unknown as OpenAICompatibleClient;

    // 1. Embedding TTL cache skips repeat API call
    const embedder = new NebiusEmbeddingProvider({
      client: mockOpenAI,
      model: "Qwen/Qwen3-Embedding-8B",
      dimensions: 1536,
    });
    const e1 = await embedder.embedText("date night in san francisco");
    const e2 = await embedder.embedText("date night in san francisco");
    assert.equal(embedNetworkCalls, 1);
    assert.deepEqual(e1.data, e2.data);

    // 2. Large cutout (>600px) gets pre-resized <= 600px AND duplicate photo upload is skipped
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-speed-"));
    tempDirs.push(tmpDir);
    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });
    const cutoutProcessor = new SharpCutoutProcessor({ storage, maxCutoutEdgePx: 600 });
    const repo = new InMemoryClosetRepository();
    const userHash = hashUserId("speed@example.com", "speed-secret");

    const largePng = await sharp({
      create: {
        width: 1200,
        height: 1200,
        channels: 4,
        background: { r: 30, g: 64, b: 175, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const first = await ingestClosetPhoto(
      { userHash, imageBuffer: largePng, mimeType: "image/png" },
      {
        visionTagger: new NebiusVisionTagger({ client: mockOpenAI, model: "mock-vision-fast" }),
        cutoutProcessor,
        embeddingProvider: embedder,
        closetRepository: repo,
      },
    );
    assert.equal(first.items.length, 1);
    assert.equal(visionCalls, 1);

    const savedMeta = await sharp(
      await fs.readFile(
        path.join(
          tmpDir,
          first.items[0]!.cutoutImageUrl.replace("http://localhost:3000/cutouts/", ""),
        ),
      ),
    ).metadata();
    assert.ok((savedMeta.width ?? 0) <= 600);
    assert.ok((savedMeta.height ?? 0) <= 600);

    // Repeat upload of identical image deduplicates without calling vision/embed again
    const second = await ingestClosetPhoto(
      { userHash, imageBuffer: largePng, mimeType: "image/png" },
      {
        visionTagger: new NebiusVisionTagger({ client: mockOpenAI, model: "mock-vision-fast" }),
        cutoutProcessor,
        embeddingProvider: embedder,
        closetRepository: repo,
      },
    );
    assert.equal(second.deduplicated, true);
    assert.equal(second.items.length, 1);
    assert.equal(visionCalls, 1);
  });

  it("handles 'skip' negative feedback, exposes GET /api/closet with cooldown status, and renders telemetry + closet UI", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-step2-"));
    tempDirs.push(tmpDir);

    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });
    const repo = new InMemoryClosetRepository();
    const userHash = hashUserId("step2@example.com", "step2-secret");
    const vec = makeDeterministicVector(7, 1536);

    const shirtUrl = await storage.uploadCutout(
      await createTransparentGarmentPng("#1e3a8a"),
      `${userHash}/top.png`,
    );
    const pantsUrl = await storage.uploadCutout(
      await createTransparentGarmentPng("#374151"),
      `${userHash}/bottom.png`,
    );

    const inserted = await repo.insertItemsTransactionally([
      {
        userHash,
        sourceImageUrl: shirtUrl,
        cutoutImageUrl: shirtUrl,
        category: "top",
        formality: 3,
        weatherTags: ["mild"],
        metadata: {
          sub_type: "navy poplin shirt",
          colors: ["navy"],
          pattern: "solid",
          fabric: "cotton",
          style_tags: ["smart"],
          bbox: [0.1, 0.1, 0.5, 0.9],
        },
        searchText: "top: navy poplin shirt",
        embedding: vec,
      },
      {
        userHash,
        sourceImageUrl: pantsUrl,
        cutoutImageUrl: pantsUrl,
        category: "bottom",
        formality: 3,
        weatherTags: ["mild"],
        metadata: {
          sub_type: "grey wool trousers",
          colors: ["grey"],
          pattern: "solid",
          fabric: "wool",
          style_tags: ["smart"],
          bbox: [0.5, 0.2, 0.9, 0.8],
        },
        searchText: "bottom: grey wool trousers",
        embedding: vec,
      },
    ]);

    const capturedAvoidIds: string[][] = [];
    const mockOpenAI = {
      chat: {
        completions: {
          create: async (params: { messages: Array<{ content: string }> }) => {
            const payload = JSON.parse(params.messages[1]!.content) as {
              avoidRecentlySkippedIds?: string[];
            };
            capturedAvoidIds.push(payload.avoidRecentlySkippedIds ?? []);
            return {
              model: "mock-stylist-model",
              usage: { completion_tokens: 80 },
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      selectedIds: {
                        top: inserted[0]!.id,
                        bottom: inserted[1]!.id,
                        dress: null,
                        shoes: null,
                        outerwear: null,
                        accessory: null,
                      },
                      suggestedLines: [
                        "Navy poplin shirt pairs cleanly with grey wool trousers.",
                        "Balanced proportions for a mild evening.",
                      ],
                      swapOptions: [],
                      missingPiece: null,
                    }),
                  },
                },
              ],
            };
          },
        },
      },
      embeddings: {
        create: async () => ({
          model: "Qwen/Qwen3-Embedding-8B",
          usage: { total_tokens: 10 },
          data: [{ embedding: vec }],
        }),
      },
    } as unknown as OpenAICompatibleClient;

    const embedder = new NebiusEmbeddingProvider({
      client: mockOpenAI,
      model: "Qwen/Qwen3-Embedding-8B",
      dimensions: 1536,
    });
    const planner = new NebiusOutfitPlanner({
      client: mockOpenAI,
      model: "mock-stylist-model",
      embeddingProvider: embedder,
      closetRepository: repo,
      weatherProvider: {
        getWeatherContext: async (city) => ({
          city,
          tempC: 18,
          feelsLikeC: 18,
          precipProb: 0,
          conditionLabel: "Clear",
          weatherTag: "mild",
        }),
      },
    });
    const app = createWardrobeApp({
      visionTagger: new NebiusVisionTagger({ client: mockOpenAI, model: "mock-vision" }),
      cutoutProcessor: new SharpCutoutProcessor({ storage }),
      embeddingProvider: embedder,
      closetRepository: repo,
      outfitPlanner: planner,
      outfitCardComposer: new SharpOutfitCardComposer({
        storage,
        localCutoutsDir: tmpDir,
        localPublicBaseUrl: "http://localhost:3000/cutouts",
      }),
      localCutoutsDir: tmpDir,
    });

    // 1. Recommend outfit, then user says "skip"
    const r1 = await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userHash, text: "dinner" }),
    });
    assert.equal(r1.status, 200);
    assert.deepEqual(capturedAvoidIds[0], []);

    const skipRes = await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userHash, text: "skip" }),
    });
    assert.equal(skipRes.status, 200);
    const skipBody = (await skipRes.json()) as { mode: string; skippedItemIds: string[] };
    assert.equal(skipBody.mode, "outfit_skipped");
    assert.equal(skipBody.skippedItemIds.length, 2);
    assert.equal(repo.outfitLogs[0]?.accepted, false);

    // Next recommendation receives recently skipped item IDs to avoid repeating
    await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userHash, text: "another dinner idea" }),
    });
    assert.equal(capturedAvoidIds[1]?.length, 2);

    // 2. Lock wear on top, then verify GET /api/closet reports inCooldown on hero top
    await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userHash, text: "wear" }),
    });
    const closetRes = await app.request(`/api/closet?userHash=${userHash}`);
    assert.equal(closetRes.status, 200);
    const closetBody = (await closetRes.json()) as {
      ok: boolean;
      total: number;
      items: Array<{ category: string; wearCount: number; inCooldown: boolean }>;
    };
    assert.equal(closetBody.ok, true);
    assert.equal(closetBody.total, 2);
    const topItem = closetBody.items.find((i) => i.category === "top")!;
    const bottomItem = closetBody.items.find((i) => i.category === "bottom")!;
    assert.equal(topItem.wearCount, 1);
    assert.equal(topItem.inCooldown, true);
    assert.equal(bottomItem.wearCount, 1);
    assert.equal(bottomItem.inCooldown, false);

    // 3. Companion UI renders telemetry pill, My Private Closet grid, and #photo-input inside #demo-form
    const homeRes = await app.request("/");
    assert.equal(homeRes.status, 200);
    const html = await homeRes.text();
    assert.match(html, /id="telemetry-pill"/);
    assert.match(html, /id="closet-grid"/);
    assert.match(html, /My Private Closet/);
    assert.match(html, /<form id="demo-form">[\s\S]*id="photo-input"[\s\S]*<\/form>/);
    assert.match(html, /id="theme-toggle"/);
    assert.match(html, /html\[data-theme="bw"\]/);
    assert.match(html, /function toggleBwTheme\(/);
    for (const match of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      assert.doesNotThrow(() => new Function(match[1] ?? ""));
    }
  });

  it("validates BrainBodySchema imageBase64/photoMode, routes OutfitCritic compare vs ingest, and guards oversized payloads", async () => {
    const validBase64 = BrainBodySchema.parse({
      chatId: "web_123",
      text: "how does this look?",
      imageBase64: Buffer.from("hello").toString("base64"),
      mimeType: "image/jpeg",
      photoMode: "compare",
    });
    assert.equal(validBase64.photoMode, "compare");

    const validUrls = BrainBodySchema.parse({
      chatId: "web_123",
      imageUrls: ["https://example.com/photo.jpg"],
    });
    assert.equal(validUrls.photoMode, "auto");

    assert.equal(
      BrainBodySchema.safeParse({
        chatId: "web_123",
        imageBase64: "A".repeat(MAX_IMAGE_BASE64_LENGTH + 10),
        mimeType: "image/jpeg",
      }).success,
      false,
    );

    assert.equal(
      BrainBodySchema.safeParse({
        chatId: "web_123",
        imageBase64: "abcd",
        mimeType: "application/pdf",
      }).success,
      false,
    );

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-critic-"));
    tempDirs.push(tmpDir);
    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });
    const repo = new InMemoryClosetRepository();
    const userHash = hashUserId("critic@example.com", "critic-secret");
    const vec = makeDeterministicVector(11, 1536);

    const blazerUrl = await storage.uploadCutout(
      await createTransparentGarmentPng("#1e3a8a"),
      `${userHash}/blazer.png`,
    );
    const loafersUrl = await storage.uploadCutout(
      await createTransparentGarmentPng("#78350f"),
      `${userHash}/loafers.png`,
    );

    const saved = await repo.insertItemsTransactionally([
      {
        userHash,
        sourceImageUrl: blazerUrl,
        cutoutImageUrl: blazerUrl,
        category: "outerwear",
        formality: 4,
        weatherTags: ["mild", "cold"],
        metadata: {
          sub_type: "navy tailored blazer",
          colors: ["navy"],
          pattern: "solid",
          fabric: "wool",
          style_tags: ["smart-casual"],
          bbox: [0.1, 0.1, 0.6, 0.9],
        },
        searchText: "outerwear: navy tailored blazer",
        embedding: vec,
      },
      {
        userHash,
        sourceImageUrl: loafersUrl,
        cutoutImageUrl: loafersUrl,
        category: "shoes",
        formality: 4,
        weatherTags: ["mild"],
        metadata: {
          sub_type: "brown suede loafers",
          colors: ["brown"],
          pattern: "solid",
          fabric: "suede",
          style_tags: ["smart-casual"],
          bbox: [0.7, 0.2, 0.95, 0.8],
        },
        searchText: "shoes: brown suede loafers",
        embedding: vec,
      },
    ]);

    let visionTaggerCalls = 0;
    let criticCalls = 0;

    const mockOpenAI = {
      chat: {
        completions: {
          create: async (params: {
            model: string;
            response_format?: { json_schema?: { name?: string } };
          }) => {
            const schemaName = params.response_format?.json_schema?.name;
            if (schemaName === "outfit_critic_comparison") {
              criticCalls += 1;
              return {
                model: "mock-vision-critic",
                usage: { completion_tokens: 120 },
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        detectedOutfit: {
                          summary: "White tee, blue jeans, and beat-up running sneakers",
                          pieces: ["white tee", "blue jeans", "running sneakers"],
                          formality: 2,
                        },
                        score: 6,
                        whatWorks: "Clean tee and denim proportions sit nicely.",
                        improvements: [
                          {
                            slot: "shoes",
                            currentPiece: "running sneakers",
                            suggestedItemId: saved[1]!.id,
                            suggestionText: "brown suede loafers from your closet",
                          },
                          {
                            slot: "outerwear",
                            currentPiece: "no layer",
                            suggestedItemId: "99999999-9999-4999-8999-999999999999", // hallucinated UUID gets stripped
                            suggestionText: "navy tailored blazer",
                          },
                        ],
                        improvedOutfitIds: [saved[0]!.id, saved[1]!.id],
                        missingPiece: {
                          itemName: "woven brown leather belt",
                          reason: "Ties the suede loafers to the waist cleanly.",
                          styleMatchTip: "Match belt leather tone to your loafers.",
                        },
                      }),
                    },
                  },
                ],
              };
            }

            visionTaggerCalls += 1;
            return {
              model: "mock-vision-ingest",
              usage: { completion_tokens: 90 },
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      items: [
                        {
                          category: "top",
                          sub_type: "cream linen shirt",
                          colors: ["cream"],
                          pattern: "solid",
                          fabric: "linen",
                          formality: 3,
                          weather_tags: ["warm", "mild"],
                          style_tags: ["casual"],
                          bbox: [0.1, 0.1, 0.6, 0.8],
                        },
                      ],
                    }),
                  },
                },
              ],
            };
          },
        },
      },
      embeddings: {
        create: async () => ({
          model: "Qwen/Qwen3-Embedding-8B",
          usage: { total_tokens: 10 },
          data: [{ embedding: vec }],
        }),
      },
    } as unknown as OpenAICompatibleClient;

    const embedder = new NebiusEmbeddingProvider({
      client: mockOpenAI,
      model: "Qwen/Qwen3-Embedding-8B",
      dimensions: 1536,
    });

    const outfitCritic = new NebiusOutfitCritic({
      client: mockOpenAI,
      model: "mock-vision-critic",
      closetRepository: repo,
      weatherProvider: {
        getWeatherContext: async (city) => ({
          city,
          tempC: 19,
          feelsLikeC: 19,
          precipProb: 0,
          conditionLabel: "Clear",
          weatherTag: "mild",
        }),
      },
    });

    const app = createWardrobeApp({
      visionTagger: new NebiusVisionTagger({
        client: mockOpenAI,
        model: "mock-vision-ingest",
      }),
      cutoutProcessor: new SharpCutoutProcessor({ storage }),
      embeddingProvider: embedder,
      closetRepository: repo,
      outfitPlanner: new NebiusOutfitPlanner({
        client: mockOpenAI,
        model: "mock-stylist",
        embeddingProvider: embedder,
        closetRepository: repo,
      }),
      outfitCardComposer: new SharpOutfitCardComposer({
        storage,
        localCutoutsDir: tmpDir,
        localPublicBaseUrl: "http://localhost:3000/cutouts",
      }),
      outfitCritic,
      localCutoutsDir: tmpDir,
    });

    const png = await createSyntheticOutfitPng();
    const imgBase64 = png.toString("base64");

    // 1. Auto mode with compare text routes to OutfitCritic + renders upgrade card
    const compareRes = await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userHash,
        text: "how does this look for dinner in San Francisco?",
        imageBase64: imgBase64,
        mimeType: "image/png",
        photoMode: "auto",
      }),
    });
    assert.equal(compareRes.status, 200);
    const compareBody = (await compareRes.json()) as {
      ok: boolean;
      mode: string;
      score: number;
      whatWorks: string;
      improvements: Array<{ suggestedItemId: string | null }>;
      improvedItems: Array<{ id: string }>;
      cardImageUrl?: string;
      telemetry: { vision?: Array<{ model: string }> };
    };
    assert.equal(compareBody.ok, true);
    assert.equal(compareBody.mode, "outfit_compared");
    assert.equal(compareBody.score, 6);
    assert.equal(compareBody.improvements[0]?.suggestedItemId, saved[1]!.id);
    assert.equal(compareBody.improvements[1]?.suggestedItemId, null);
    assert.equal(compareBody.improvedItems.length, 2);
    assert.ok(compareBody.cardImageUrl?.endsWith(".png"));
    assert.equal(compareBody.telemetry.vision?.[0]?.model, "mock-vision-critic");
    assert.equal(criticCalls, 1);
    assert.equal(visionTaggerCalls, 0);

    // 2. Explicit ingest mode routes to VisionTagger + ClosetRepository
    const ingestRes = await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userHash,
        text: "save this shirt",
        imageBase64: imgBase64,
        mimeType: "image/png",
        photoMode: "ingest",
      }),
    });
    assert.equal(ingestRes.status, 200);
    const ingestBody = (await ingestRes.json()) as {
      mode: string;
      taggedItems: Array<{ category: string }>;
    };
    assert.equal(ingestBody.mode, "closet_ingested");
    assert.equal(ingestBody.taggedItems.length, 1);
    assert.equal(visionTaggerCalls, 1);
    assert.equal(repo.items.length, 3);

    // 3. Oversized payload rejected cleanly with HTTP 400
    const badRes = await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userHash,
        text: "rate",
        imageBase64: "A".repeat(MAX_IMAGE_BASE64_LENGTH + 1),
        mimeType: "image/jpeg",
      }),
    });
    assert.equal(badRes.status, 400);

    // 4. Per-user /api/turns isolation + refresh + JSON error guard
    await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: "user_one", text: "wear" }),
    });
    const t1 = (await (await app.request("/api/turns?chatId=user_one")).json()) as {
      turns: Array<{ text: string }>;
    };
    const t2 = (await (await app.request("/api/turns?chatId=user_two")).json()) as {
      turns: Array<{ text: string }>;
    };
    const tAnon = (await (await app.request("/api/turns")).json()) as {
      turns: Array<{ text: string }>;
    };
    assert.equal(t1.turns.length, 2);
    assert.equal(t2.turns.length, 0);
    assert.equal(tAnon.turns.length, 0);

    const refRes = await app.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: "user_one", text: "refresh" }),
    });
    assert.equal(refRes.status, 200);
    const t1After = (await (await app.request("/api/turns?chatId=user_one")).json()) as {
      turns: Array<{ text: string }>;
    };
    assert.equal(t1After.turns.length, 0);

    // Explicit photoMode: "compare" without OutfitCritic returns clean JSON 400 instead of 500 or silent ingest
    const noCriticApp = createWardrobeApp({
      visionTagger: new NebiusVisionTagger({
        client: mockOpenAI,
        model: "mock-vision-ingest",
      }),
      cutoutProcessor: new SharpCutoutProcessor({ storage }),
      embeddingProvider: embedder,
      closetRepository: repo,
      outfitPlanner: new NebiusOutfitPlanner({
        client: mockOpenAI,
        model: "mock-stylist",
        embeddingProvider: embedder,
        closetRepository: repo,
      }),
      outfitCardComposer: new SharpOutfitCardComposer({
        storage,
        localCutoutsDir: tmpDir,
        localPublicBaseUrl: "http://localhost:3000/cutouts",
      }),
    });
    const noCriticRes = await noCriticApp.request("/api/brain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userHash,
        text: "compare",
        imageBase64: imgBase64,
        mimeType: "image/png",
        photoMode: "compare",
      }),
    });
    assert.equal(noCriticRes.status, 400);
    const noCriticBody = (await noCriticRes.json()) as { ok: boolean; error: string };
    assert.equal(noCriticBody.ok, false);
    assert.match(noCriticBody.error, /not configured/i);
  });
});
