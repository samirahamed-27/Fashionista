import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import sharp from "sharp";
import { NebiusEmbeddingProvider } from "../src/ai/embedding-provider.js";
import type { OpenAICompatibleClient } from "../src/ai/nebius-client.js";
import { NebiusOutfitPlanner } from "../src/ai/outfit-planner.js";
import {
  NebiusVisionTagger,
  buildCanonicalSearchText,
} from "../src/ai/vision-tagger.js";
import { createWardrobeApp } from "../src/api/app.js";
import { hashUserId, loadNebiusConfig, redactPii } from "../src/config/env.js";
import { buildCandidateItemsQuery } from "../src/db/closet-repository.js";
import {
  SharpCutoutProcessor,
  computeCropBox,
} from "../src/media/cutout-processor.js";
import { ingestClosetPhoto } from "../src/pipeline/ingest-closet-photo.js";
import {
  BreezeContextClient,
  type BreezeExternalContext,
} from "../src/services/breeze-client.js";
import {
  buildEnrichedBreezeReply,
  createFeatureSafeBreezeAdapter,
} from "../src/services/breeze-bridge.js";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  SharpOutfitCardComposer,
} from "../src/services/outfit-card.js";
import { StylistEnrichmentService } from "../src/services/stylist-enrichment.js";
import { handleStylistMessage } from "../src/services/stylist-turn.js";
import {
  OpenMeteoWeatherProvider,
  extractOccasionAndCity,
} from "../src/services/weather.js";
import { LocalStorageProvider } from "../src/storage/storage-provider.js";
import {
  VisionDetectionOutputSchema,
  type CandidateClosetItem,
  type CandidateItemQuery,
  type ClosetItemRecord,
  type ClosetRepository,
  type NewClosetItem,
  type NewOutfitLog,
  type OutfitLogRecord,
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
      return true;
    });

    return filtered
      .map((item) => ({
        ...item,
        distance: cosineDistance(item.embedding, query.occasionEmbedding),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, query.limit ?? 20);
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

  async getItemsByIds(userHash: string, itemIds: string[]): Promise<ClosetItemRecord[]> {
    return this.items.filter(
      (item) => item.userHash === userHash && itemIds.includes(item.id),
    );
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

  it("generates parameterized hybrid pgvector + metadata SQL queries", () => {
    const userHash = hashUserId("+15551234567", "test-secret");
    const vec = makeDeterministicVector(3, 1536);

    const built = buildCandidateItemsQuery({
      userHash,
      occasionEmbedding: vec,
      formalityRange: [3, 5],
      weatherTag: "cool",
      excludeRecentlyWornDays: 7,
      limit: 20,
    });

    assert.match(built.text, /WHERE user_hash = \$1/);
    assert.match(built.text, /formality BETWEEN \$3 AND \$4/);
    assert.match(built.text, /\$5 = ANY\(weather_tags\)/);
    assert.match(
      built.text,
      /last_worn_at IS NULL OR last_worn_at < now\(\) - \(\$6::int \* interval '1 day'\)/,
    );
    assert.match(built.text, /ORDER BY embedding <=> \$2::vector ASC/);
    assert.match(built.text, /LIMIT \$7/);
    assert.equal(built.values[0], userHash);
    assert.equal(built.values[2], 3);
    assert.equal(built.values[3], 5);
    assert.equal(built.values[4], "cool");
    assert.equal(built.values[5], 7);
    assert.equal(built.values[6], 20);
  });

  it("parses occasion/city, caches Open-Meteo responses, and falls back gracefully on timeout", async () => {
    const parsed = extractOccasionAndCity(
      "rooftop drinks in San Francisco tomorrow",
      "New York",
    );
    assert.equal(parsed.city, "San Francisco");
    assert.equal(parsed.dateOffsetDays, 1);
    assert.match(parsed.occasion, /rooftop drinks/i);

    const fallbackCity = extractOccasionAndCity("casual coffee today", "Austin");
    assert.equal(fallbackCity.city, "Austin");
    assert.equal(fallbackCity.dateOffsetDays, 0);

    let fetchCount = 0;
    const provider = new OpenMeteoWeatherProvider({
      fetchImpl: async (url) => {
        fetchCount += 1;
        const u = String(url);
        if (u.includes("geocoding-api")) {
          return new Response(
            JSON.stringify({
              results: [{ name: "San Francisco", latitude: 37.77, longitude: -122.42 }],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            current: {
              temperature_2m: 17.2,
              apparent_temperature: 16.4,
              precipitation_probability: 10,
              weather_code: 2,
            },
            daily: {
              temperature_2m_max: [18, 15],
              apparent_temperature_max: [17, 14],
              precipitation_probability_max: [10, 75],
              weather_code: [2, 63],
            },
          }),
          { status: 200 },
        );
      },
    });

    const w1 = await provider.getWeatherContext("San Francisco", 0);
    assert.equal(w1.city, "San Francisco");
    assert.equal(w1.tempC, 17);
    assert.equal(w1.weatherTag, "mild");
    assert.equal(w1.conditionLabel, "Partly cloudy");
    assert.equal(fetchCount, 2);

    // 30-minute cache prevents repeat network fetches
    const w1Cached = await provider.getWeatherContext("san francisco", 0);
    assert.equal(w1Cached.tempC, 17);
    assert.equal(fetchCount, 2);

    // Tomorrow forecast detects rain
    const wTomorrow = await provider.getWeatherContext("San Francisco", 1);
    assert.equal(wTomorrow.weatherTag, "rain");
    assert.equal(wTomorrow.precipProb, 75);

    // Timeout fallback returns mild fallback weather without throwing
    const slowProvider = new OpenMeteoWeatherProvider({
      timeoutMs: 15,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    });
    const fallback = await slowProvider.getWeatherContext("Chicago", 0);
    assert.equal(fallback.city, "Chicago");
    assert.equal(fallback.weatherTag, "mild");
    assert.equal(fallback.fallback, true);
  });

  it("composes a crisp 1080x1350 flat-lay PNG card from transparent garment PNGs", async () => {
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

    const result = await composer.composeOutfitCard({
      userHash: "u_0123456789abcdef01234567",
      outfitLogId: "11111111-1111-4000-8000-000000000001",
      occasionText: "Rooftop Dinner",
      weatherContext: {
        city: "San Francisco",
        tempC: 17,
        conditionLabel: "Partly cloudy",
        weatherTag: "mild",
      },
      selectedItems: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          category: "top",
          sub_type: "navy linen shirt",
          colors: ["navy"],
          cutoutImageUrl: shirtUrl,
          sourceImageUrl: shirtUrl,
          formality: 3,
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          category: "bottom",
          sub_type: "charcoal chinos",
          colors: ["charcoal"],
          cutoutImageUrl: pantsUrl,
          sourceImageUrl: pantsUrl,
          formality: 3,
        },
        {
          id: "00000000-0000-4000-8000-000000000003",
          category: "shoes",
          sub_type: "white leather sneakers",
          colors: ["white"],
          cutoutImageUrl: shoesUrl,
          sourceImageUrl: shoesUrl,
          formality: 2,
        },
      ],
      swapOptions: [
        {
          key: "1",
          slot: "shoes",
          itemId: "00000000-0000-4000-8000-000000000004",
          label: "brown suede loafers",
        },
        {
          key: "2",
          slot: "outerwear",
          itemId: "00000000-0000-4000-8000-000000000005",
          label: "olive overshirt",
        },
      ],
    });

    const meta = await sharp(result.cardBuffer).metadata();
    assert.equal(meta.format, "png");
    assert.equal(meta.width, CARD_WIDTH);
    assert.equal(meta.height, CARD_HEIGHT);
    assert.equal(
      result.cardImageUrl,
      "http://localhost:3000/cutouts/outfits/u_0123456789abcdef01234567/11111111-1111-4000-8000-000000000001.png",
    );
    assert.ok(result.renderMs >= 1);
  });

  it("handles end-to-end ingestion, weather-aware recommendation, instant '1' swap without LLM, and 'wear' lock-in", async () => {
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
          create: async (params: { model: string }) => {
            if (params.model === "mock-vision-model") {
              return {
                model: "mock-vision-model",
                usage: { completion_tokens: 210 },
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
                            style_tags: ["smart-casual", "dinner"],
                            bbox: [0.05, 0.18, 0.4, 0.82],
                          },
                          {
                            category: "bottom",
                            sub_type: "charcoal tailored trousers",
                            colors: ["charcoal"],
                            pattern: "solid",
                            fabric: "wool",
                            formality: 4,
                            weather_tags: ["mild", "cold"],
                            style_tags: ["smart-casual", "dinner"],
                            bbox: [0.42, 0.22, 0.72, 0.78],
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
                            bbox: [0.74, 0.25, 0.86, 0.75],
                          },
                          {
                            category: "shoes",
                            sub_type: "brown suede loafers",
                            colors: ["brown"],
                            pattern: "solid",
                            fabric: "suede",
                            formality: 4,
                            weather_tags: ["mild", "warm"],
                            style_tags: ["dressy", "dinner"],
                            bbox: [0.87, 0.25, 0.98, 0.75],
                          },
                        ],
                      }),
                    },
                  },
                ],
              };
            }

            plannerLlmCalls += 1;
            const topId = repo.items.find((i) => i.category === "top")?.id ?? null;
            const bottomId = repo.items.find((i) => i.category === "bottom")?.id ?? null;
            const sneakers = repo.items.find((i) =>
              i.metadata.sub_type.includes("sneakers"),
            );
            const loafers = repo.items.find((i) =>
              i.metadata.sub_type.includes("loafers"),
            );

            return {
              model: "mock-stylist-model",
              usage: { completion_tokens: 110 },
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      selectedIds: {
                        top: topId,
                        bottom: bottomId,
                        shoes: sneakers?.id ?? null,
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
                          itemId: loafers?.id ?? "99999999-9999-4999-8999-999999999999",
                          label: "brown suede loafers",
                        },
                        {
                          key: "2",
                          slot: "shoes",
                          itemId: "99999999-9999-4999-8999-999999999999", // hallucinated UUID gets filtered
                          label: "ghost boots",
                        },
                      ],
                      missingPiece: "lightweight navy blazer for breezy nights",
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
    const ingestBody = (await ingestRes.json()) as Awaited<
      ReturnType<typeof ingestClosetPhoto>
    >;
    assert.equal(ingestBody.items.length, 4);

    // 1. Unified stylist turn: ask for outfit in San Francisco
    const turnDeps = {
      visionTagger,
      cutoutProcessor,
      embeddingProvider,
      closetRepository: repo,
      outfitPlanner,
      outfitCardComposer,
    };

    const recTurn = await handleStylistMessage(
      {
        userHash,
        text: "dinner in San Francisco tonight",
      },
      turnDeps,
    );

    assert.equal(plannerLlmCalls, 1);
    assert.equal(recTurn.telemetry.mode, "outfit_recommend");
    assert.ok(recTurn.mediaUrl?.endsWith(".png"));
    assert.match(recTurn.text, /Reply 1 for brown suede loafers/);
    assert.doesNotMatch(recTurn.text, /ghost boots/);
    assert.equal(repo.outfitLogs.length, 1);
    assert.equal(repo.outfitLogs[0]?.selectedItems.length, 3);
    assert.equal(repo.outfitLogs[0]?.swapOptions.length, 1);

    // 2. Instant swap "1" -> MUST NOT call LLM again
    const swapTurn = await handleStylistMessage({ userHash, text: "1" }, turnDeps);
    assert.equal(plannerLlmCalls, 1);
    assert.equal(swapTurn.telemetry.mode, "instant_swap");
    assert.match(swapTurn.text, /Swapped to brown suede loafers\. Reply WEAR to lock it in\./);
    assert.ok(swapTurn.mediaUrl && swapTurn.mediaUrl !== recTurn.mediaUrl);
    assert.ok((swapTurn.telemetry.renderMs ?? 0) >= 1);

    const loafersId = repo.items.find((i) => i.metadata.sub_type.includes("loafers"))!.id;
    assert.ok(repo.outfitLogs[0]!.itemIds.includes(loafersId));

    // 3. "wear" locks in outfit, sets accepted=true, and increments wear_count + last_worn_at
    const wearTurn = await handleStylistMessage({ userHash, text: "WEAR" }, turnDeps);
    assert.equal(wearTurn.telemetry.mode, "wear_lock");
    assert.match(wearTurn.text, /Locked in/i);
    assert.equal(repo.outfitLogs[0]?.accepted, true);

    const wornLoafers = repo.items.find((i) => i.id === loafersId)!;
    assert.equal(wornLoafers.wearCount, 1);
    assert.ok(wornLoafers.lastWornAt instanceof Date);

    // 4. Subsequent candidate search excluding recently worn (2 days) excludes worn items
    const remainingCandidates = await repo.findCandidateItems({
      userHash,
      occasionEmbedding: makeDeterministicVector(1, 1536),
      excludeRecentlyWornDays: 2,
    });
    assert.equal(remainingCandidates.length, 1);
    assert.match(remainingCandidates[0]!.metadata.sub_type, /sneakers/);
  });

  it("fetches optional breeze context read-only, exposes POST /api/stylist/enrich, and preserves breeze replies cleanly", async () => {
    // 1. Unset BREEZE_API_URL -> graceful null
    const unsetClient = new BreezeContextClient({ baseUrl: "" });
    assert.equal(unsetClient.isConfigured(), false);
    assert.equal(
      await unsetClient.fetchContext({
        userHash: "u_0123456789abcdef01234567",
        text: "dinner",
      }),
      null,
    );

    // 2. Unreachable / slow BREEZE_API_URL -> graceful null without throwing
    const unreachableClient = new BreezeContextClient({
      baseUrl: "https://breeze.example.internal",
      timeoutMs: 20,
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    assert.equal(
      await unreachableClient.fetchContext({
        userHash: "u_0123456789abcdef01234567",
        text: "dinner",
      }),
      null,
    );

    // 3. Configured breeze API -> read-only GET with Bearer token, flows into /api/stylist/enrich
    const breezeRequests: Array<{ url: string; method?: string; auth?: string }> = [];
    const liveBreezeClient = new BreezeContextClient({
      baseUrl: "https://breeze.example.internal",
      apiKey: "breeze_test_key",
      fetchImpl: async (url, init) => {
        breezeRequests.push({
          url: String(url),
          method: init?.method,
          auth: (init?.headers as Record<string, string> | undefined)?.Authorization,
        });
        return new Response(
          JSON.stringify({
            context: {
              preferredCity: "Seattle",
              stylePreferences: ["minimalist", "layered"],
              replyHint: "keep it smart-casual",
            } satisfies BreezeExternalContext,
          }),
          { status: 200 },
        );
      },
    });

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "fashionista-breeze-"));
    tempDirs.push(tmpDir);

    const storage = new LocalStorageProvider({
      baseDir: tmpDir,
      publicBaseUrl: "http://localhost:3000/cutouts",
    });
    const cutoutProcessor = new SharpCutoutProcessor({ storage });
    const repo = new InMemoryClosetRepository();
    const userHash = hashUserId("+14155550101", "breeze-secret");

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
          style_tags: ["minimalist", "smart-casual"],
          bbox: [0.1, 0.1, 0.5, 0.9],
        },
        searchText: "top: merino knit polo",
        embedding: makeDeterministicVector(10, 1536),
      },
    ]);

    let capturedExternalContext: unknown = null;
    const mockOpenAI = {
      chat: {
        completions: {
          create: async (params: { messages: Array<{ role: string; content: string }> }) => {
            const userPayload = JSON.parse(params.messages[1]!.content) as {
              externalContext: unknown;
            };
            capturedExternalContext = userPayload.externalContext;
            const topId = repo.items[0]!.id;
            return {
              model: "mock-stylist-model",
              usage: { completion_tokens: 70 },
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      selectedIds: {
                        top: topId,
                        bottom: null,
                        dress: null,
                        shoes: null,
                        outerwear: null,
                        accessory: null,
                      },
                      suggestedLines: [
                        "Merino knit polo fits Seattle's 15C drizzle nicely.",
                        "Minimalist drape keeps dinner effortless.",
                      ],
                      swapOptions: [],
                      missingPiece: "water-resistant chelsea boots",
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

    const app = createWardrobeApp({
      visionTagger,
      cutoutProcessor,
      embeddingProvider,
      closetRepository: repo,
      outfitPlanner,
      outfitCardComposer,
      breezeClient: liveBreezeClient,
      localCutoutsDir: tmpDir,
    });

    const enrichRes = await app.request("/api/stylist/enrich", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userHash,
        text: "coffee and dinner",
      }),
    });

    assert.equal(enrichRes.status, 200);
    const enrichData = (await enrichRes.json()) as {
      ok: boolean;
      mode: string;
      breezeContextUsed: boolean;
      cardImageUrl?: string;
      weatherContext: { city?: string };
      suggestedLines: [string, string];
      suggestedStylistLines: [string, string];
    };

    assert.equal(enrichData.ok, true);
    assert.equal(enrichData.mode, "outfit_recommendation");
    assert.equal(enrichData.breezeContextUsed, true);
    assert.equal(enrichData.weatherContext.city, "Seattle");
    assert.equal(breezeRequests[0]?.method, "GET");
    assert.equal(breezeRequests[0]?.auth, "Bearer breeze_test_key");
    assert.deepEqual((capturedExternalContext as BreezeExternalContext).preferredCity, "Seattle");
    assert.ok(enrichData.cardImageUrl?.endsWith(".png"));
    assert.equal(enrichData.suggestedLines.length, 2);
    assert.deepEqual(enrichData.suggestedStylistLines, enrichData.suggestedLines);

    // 4. Feature-safe adapter preserves breeze's reply text verbatim and attaches MMS card
    const enrichmentSvc = new StylistEnrichmentService({
      visionTagger,
      cutoutProcessor,
      embeddingProvider,
      closetRepository: repo,
      outfitPlanner,
      outfitCardComposer,
      breezeClient: liveBreezeClient,
    });

    const adapter = createFeatureSafeBreezeAdapter({
      enabled: true,
      enrichFn: (args) => enrichmentSvc.enrichTurn(args),
    });

    const adapted = await adapter({
      userHash,
      inboundText: "coffee and dinner",
      generateBreezeReply: async () => ({
        reply: "Samir's custom reply text stays intact!",
      }),
    });

    assert.equal(adapted.replyText, "Samir's custom reply text stays intact!");
    assert.equal(adapted.parts[0]?.type, "text");
    assert.equal(adapted.parts[1]?.type, "media");
    assert.ok(adapted.cardImageUrl?.endsWith(".png"));

    // Disabled or throwing adapter still preserves breeze's reply without failing
    const disabledEnvelope = buildEnrichedBreezeReply({
      breezeReplyText: "Fallback breeze reply",
      enrichment: null,
    });
    assert.equal(disabledEnvelope.replyText, "Fallback breeze reply");
    assert.equal(disabledEnvelope.parts.length, 1);
  });
});
