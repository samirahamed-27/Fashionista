import {
  OpenMeteoWeatherProvider,
  extractOccasionAndCity,
  type WeatherProvider,
} from "../services/weather.js";
import {
  GARMENT_CATEGORIES,
  HERO_CATEGORIES,
  OutfitSelectionSchema,
  SWAP_SLOTS,
  TripCapsuleSelectionSchema,
  UserHashSchema,
  type CandidateClosetItem,
  type ClosetRepository,
  type EmbeddingProvider,
  type GarmentCategory,
  type MissingPiece,
  type NebiusResult,
  type OutfitPlanner,
  type OutfitRecommendationResult,
  type OutfitSelection,
  type PlanTripCapsuleInput,
  type RecommendOutfitInput,
  type SelectedOutfitItemSnapshot,
  type SwapOption,
  type SwapSlot,
  type TripCapsuleResult,
  type TripCapsuleSelection,
  type TripDayOutfit,
  type TripWeatherForecast,
  type WeatherContext,
} from "../types/wardrobe.js";
import {
  computeTelemetry,
  createNebiusClient,
  parseJsonContent,
  type OpenAICompatibleClient,
} from "./nebius-client.js";

export function buildOccasionQueryText(
  occasionText: string,
  weatherContext?: WeatherContext,
): string {
  const parts = [occasionText.trim()];
  if (weatherContext) {
    if (weatherContext.summary) parts.push(`weather: ${weatherContext.summary}`);
    if (weatherContext.conditionLabel || weatherContext.condition) {
      parts.push(`condition: ${weatherContext.conditionLabel ?? weatherContext.condition}`);
    }
    if (typeof weatherContext.tempC === "number") {
      parts.push(`temperature: ${weatherContext.tempC}C`);
    }
    if (weatherContext.weatherTag) parts.push(`weather tag: ${weatherContext.weatherTag}`);
  }
  return parts.join(" | ");
}

export function groupCandidatesByCategory(
  candidates: CandidateClosetItem[],
): Record<GarmentCategory, CandidateClosetItem[]> {
  const grouped: Record<GarmentCategory, CandidateClosetItem[]> = {
    top: [],
    bottom: [],
    shoes: [],
    outerwear: [],
    dress: [],
    accessory: [],
  };

  for (const item of candidates) {
    grouped[item.category].push(item);
  }

  return grouped;
}

export function toSelectedSnapshot(
  item: CandidateClosetItem,
): SelectedOutfitItemSnapshot {
  return {
    id: item.id,
    category: item.category,
    sub_type: item.metadata.sub_type,
    colors: item.metadata.colors,
    cutoutImageUrl: item.cutoutImageUrl,
    sourceImageUrl: item.sourceImageUrl,
    formality: item.formality,
  };
}

export function clampStylistLines(
  lines: [string, string],
  maxTotalChars = 140,
): [string, string] {
  const clean = (s: string) => s.replace(/\s+/g, " ").trim();
  let l1 = clean(lines[0]);
  let l2 = clean(lines[1]);

  if (l1.length + l2.length <= maxTotalChars) {
    return [l1, l2];
  }

  const budget1 = Math.min(l1.length, Math.floor(maxTotalChars * 0.55));
  if (l1.length > budget1) {
    l1 = `${l1.slice(0, Math.max(1, budget1 - 1)).trimEnd()}…`;
  }
  const budget2 = Math.max(10, maxTotalChars - l1.length);
  if (l2.length > budget2) {
    l2 = `${l2.slice(0, Math.max(1, budget2 - 1)).trimEnd()}…`;
  }
  return [l1, l2];
}

const MISSING_PIECE_JSON_SCHEMA = {
  type: ["object", "null"],
  additionalProperties: false,
  required: ["itemName", "reason", "styleMatchTip"],
  properties: {
    itemName: { type: "string" },
    reason: { type: "string" },
    styleMatchTip: { type: "string" },
  },
} as const;

export const OUTFIT_SELECTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["selectedIds", "suggestedLines", "swapOptions", "missingPiece"],
  properties: {
    selectedIds: {
      type: "object",
      additionalProperties: false,
      properties: {
        top: { type: ["string", "null"] },
        bottom: { type: ["string", "null"] },
        dress: { type: ["string", "null"] },
        shoes: { type: ["string", "null"] },
        outerwear: { type: ["string", "null"] },
        accessory: { type: ["string", "null"] },
      },
    },
    suggestedLines: {
      type: "array",
      minItems: 2,
      maxItems: 2,
      items: { type: "string" },
    },
    swapOptions: {
      type: "array",
      maxItems: 2,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "slot", "itemId", "label"],
        properties: {
          key: { type: "string", enum: ["1", "2"] },
          slot: { type: "string", enum: [...SWAP_SLOTS] },
          itemId: { type: "string" },
          label: { type: "string" },
        },
      },
    },
    missingPiece: MISSING_PIECE_JSON_SCHEMA,
  },
} as const;

export const TRIP_CAPSULE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["capsuleItemIds", "dailyOutfits", "missingPiece", "packingTip"],
  properties: {
    capsuleItemIds: {
      type: "array",
      minItems: 1,
      maxItems: 6,
      items: { type: "string" },
    },
    dailyOutfits: {
      type: "array",
      minItems: 1,
      maxItems: 7,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["day", "label", "itemIds"],
        properties: {
          day: { type: "integer", minimum: 1, maximum: 7 },
          label: { type: "string" },
          itemIds: {
            type: "array",
            minItems: 1,
            items: { type: "string" },
          },
        },
      },
    },
    missingPiece: MISSING_PIECE_JSON_SCHEMA,
    packingTip: { type: "string" },
  },
} as const;

function shortItemLabel(item: CandidateClosetItem): string {
  const color = item.metadata.colors[0] ? `${item.metadata.colors[0]} ` : "";
  return `${color}${item.metadata.sub_type}`.trim();
}

function sanitizeSelectionAgainstCandidates(
  rawSelection: OutfitSelection,
  candidates: CandidateClosetItem[],
  candidatesById: Map<string, CandidateClosetItem>,
  cooldownFallbackNote: string | null,
): { selection: OutfitSelection; selectedItems: CandidateClosetItem[] } {
  const selectedIds: OutfitSelection["selectedIds"] = {};
  const selectedItems: CandidateClosetItem[] = [];
  const selectedIdSet = new Set<string>();

  for (const category of GARMENT_CATEGORIES) {
    const candidateId = rawSelection.selectedIds[category] ?? null;
    if (!candidateId) {
      selectedIds[category] = null;
      continue;
    }
    const item = candidatesById.get(candidateId);
    if (item && item.category === category && !selectedIdSet.has(item.id)) {
      selectedIds[category] = item.id;
      selectedItems.push(item);
      selectedIdSet.add(item.id);
    } else {
      selectedIds[category] = null;
    }
  }

  const validSwaps: SwapOption[] = [];
  const usedSwapIds = new Set<string>();
  const usedSwapKeys = new Set<"1" | "2">();

  for (const opt of rawSelection.swapOptions) {
    const candidate = candidatesById.get(opt.itemId);
    if (
      candidate &&
      !selectedIdSet.has(candidate.id) &&
      !usedSwapIds.has(candidate.id) &&
      (SWAP_SLOTS as readonly string[]).includes(candidate.category) &&
      !usedSwapKeys.has(opt.key)
    ) {
      validSwaps.push({
        key: opt.key,
        slot: candidate.category as SwapSlot,
        itemId: candidate.id,
        label: opt.label.trim() || shortItemLabel(candidate),
      });
      usedSwapIds.add(candidate.id);
      usedSwapKeys.add(opt.key);
    }
  }

  for (const key of ["1", "2"] as const) {
    if (usedSwapKeys.has(key)) continue;
    const alt = candidates.find(
      (c) =>
        !selectedIdSet.has(c.id) &&
        !usedSwapIds.has(c.id) &&
        (SWAP_SLOTS as readonly string[]).includes(c.category),
    );
    if (!alt) break;
    validSwaps.push({
      key,
      slot: alt.category as SwapSlot,
      itemId: alt.id,
      label: shortItemLabel(alt),
    });
    usedSwapIds.add(alt.id);
    usedSwapKeys.add(key);
  }

  validSwaps.sort((a, b) => Number(a.key) - Number(b.key));

  const lines: [string, string] = cooldownFallbackNote
    ? clampStylistLines([rawSelection.suggestedLines[0], cooldownFallbackNote], 140)
    : clampStylistLines(rawSelection.suggestedLines, 140);

  return {
    selection: {
      selectedIds,
      suggestedLines: lines,
      swapOptions: validSwaps,
      missingPiece: rawSelection.missingPiece ?? null,
    },
    selectedItems,
  };
}

function sanitizeTripCapsuleAgainstCandidates(
  raw: TripCapsuleSelection,
  days: number,
  candidates: CandidateClosetItem[],
  candidatesById: Map<string, CandidateClosetItem>,
): {
  capsuleItems: CandidateClosetItem[];
  dailyOutfits: TripDayOutfit[];
  missingPiece: MissingPiece | null;
  packingTip: string;
} {
  const seenCapsule = new Set<string>();
  const capsuleItems: CandidateClosetItem[] = [];

  for (const id of raw.capsuleItemIds) {
    const item = candidatesById.get(id);
    if (item && !seenCapsule.has(item.id)) {
      seenCapsule.add(item.id);
      capsuleItems.push(item);
    }
    if (capsuleItems.length >= 6) break;
  }

  // Ensure up to 5-6 versatile pieces if LLM returned fewer valid IDs
  if (capsuleItems.length < Math.min(5, candidates.length)) {
    for (const c of candidates) {
      if (!seenCapsule.has(c.id)) {
        seenCapsule.add(c.id);
        capsuleItems.push(c);
      }
      if (capsuleItems.length >= Math.min(6, candidates.length)) break;
    }
  }

  const capsuleIdSet = new Set(capsuleItems.map((i) => i.id));
  const dailyOutfits: TripDayOutfit[] = [];

  for (let d = 1; d <= days; d++) {
    const rawDay = raw.dailyOutfits.find((o) => o.day === d) ?? raw.dailyOutfits[d - 1];
    const validIds = (rawDay?.itemIds ?? []).filter((id) => capsuleIdSet.has(id));
    const fallbackIds =
      validIds.length > 0
        ? validIds
        : capsuleItems.slice(0, Math.min(3, capsuleItems.length)).map((i) => i.id);

    dailyOutfits.push({
      day: d,
      label: rawDay?.label?.trim() || `Day ${d}`,
      itemIds: fallbackIds,
    });
  }

  return {
    capsuleItems,
    dailyOutfits,
    missingPiece: raw.missingPiece ?? null,
    packingTip: raw.packingTip.trim(),
  };
}

function evaluateDeterministicMissingPiece(params: {
  selectedOrCapsuleItems: CandidateClosetItem[];
  weatherTag?: string;
  maxPrecipProb?: number;
  occasionText: string;
}): MissingPiece | null {
  const cats = new Set(params.selectedOrCapsuleItems.map((i) => i.category));
  const labels = params.selectedOrCapsuleItems
    .map((i) => i.metadata.sub_type.toLowerCase())
    .join(" ");

  const isRainy =
    params.weatherTag === "rain" || (params.maxPrecipProb ?? 0) >= 45;
  if (isRainy && !/(rain|waterproof|trench|parka|shell|anorak)/.test(labels)) {
    return {
      itemName: "waterproof trench or shell jacket",
      reason: "High rain risk in the forecast without a weather-sealed outer layer.",
      styleMatchTip: "A neutral stone or navy trench layers cleanly over your tops.",
    };
  }

  if (
    /\b(work|office|client|conference|meeting|interview)\b/i.test(params.occasionText) &&
    !cats.has("outerwear")
  ) {
    return {
      itemName: "tailored navy or charcoal blazer",
      reason: "Elevates smart-casual separates for work and client settings.",
      styleMatchTip: "Structured shoulders sharpen chinos or button-downs instantly.",
    };
  }

  if (!cats.has("shoes")) {
    return {
      itemName: "versatile leather sneakers or loafers",
      reason: "No matching footwear saved for this weather/occasion.",
      styleMatchTip: "Minimalist leather or suede anchors the outfit cleanly.",
    };
  }

  return null;
}

export class NebiusOutfitPlanner implements OutfitPlanner {
  private readonly client: OpenAICompatibleClient;
  private readonly model: string;
  private readonly embeddingProvider: EmbeddingProvider;
  private readonly closetRepository: ClosetRepository;
  private readonly weatherProvider: WeatherProvider;
  private readonly timeoutMs: number;

  constructor(options: {
    embeddingProvider: EmbeddingProvider;
    closetRepository: ClosetRepository;
    weatherProvider?: WeatherProvider;
    client?: OpenAICompatibleClient;
    model?: string;
    timeoutMs?: number;
  }) {
    this.embeddingProvider = options.embeddingProvider;
    this.closetRepository = options.closetRepository;
    this.weatherProvider = options.weatherProvider ?? new OpenMeteoWeatherProvider();
    this.timeoutMs = options.timeoutMs ?? 6000;

    if (options.client && options.model) {
      this.client = options.client;
      this.model = options.model;
    } else {
      const { client, config } = createNebiusClient();
      this.client = options.client ?? client;
      this.model = options.model ?? config.modelId;
    }
  }

  async recommendOutfit(
    input: RecommendOutfitInput,
  ): Promise<NebiusResult<OutfitRecommendationResult>> {
    const userHash = UserHashSchema.parse(input.userHash);
    const contextCity =
      typeof input.externalContext?.preferredCity === "string"
        ? input.externalContext.preferredCity
        : undefined;
    const parsedOccasion = extractOccasionAndCity(
      input.occasionText,
      input.defaultCity ?? contextCity,
    );

    const weatherContext: WeatherContext =
      input.weatherContext ??
      (await this.weatherProvider.getWeatherContext(
        parsedOccasion.city ?? "San Francisco",
        parsedOccasion.dateOffsetDays,
      ));

    const occasionQuery = buildOccasionQueryText(
      parsedOccasion.occasion || input.occasionText,
      weatherContext,
    );

    const [embedResult, latestLog] = await Promise.all([
      this.embeddingProvider.embedText(occasionQuery),
      this.closetRepository.getLatestOutfitLog(userHash),
    ]);
    const heroCooldownDays = input.excludeRecentlyWornDays ?? 2;
    const recentlySkippedItemIds =
      latestLog &&
      latestLog.accepted === false &&
      Date.now() - latestLog.createdAt.getTime() < 24 * 3600_000
        ? latestLog.itemIds
        : [];

    // 1. Primary query: hard 48h cooldown on hero pieces (top, dress, outerwear) + weatherTag
    let candidates = await this.closetRepository.findCandidateItems({
      userHash,
      occasionEmbedding: embedResult.data,
      formalityRange: input.formalityRange,
      weatherTag: weatherContext.weatherTag,
      heroCooldownDays,
      limit: 20,
    });

    // Relax strict weatherTag while preserving hard 48h hero cooldown if < 2 items match
    if (candidates.length < 2 && weatherContext.weatherTag) {
      const relaxedWeather = await this.closetRepository.findCandidateItems({
        userHash,
        occasionEmbedding: embedResult.data,
        formalityRange: input.formalityRange,
        heroCooldownDays,
        limit: 20,
      });
      if (relaxedWeather.length > candidates.length) {
        candidates = relaxedWeather;
      }
    }

    // 2. Check hero categories (top, dress, outerwear): fallback gracefully ONLY if < 2 hero pieces exist
    let cooldownFallbackNote: string | null = null;
    const availableHeroCount = candidates.filter((c) =>
      (HERO_CATEGORIES as readonly string[]).includes(c.category),
    ).length;

    if (availableHeroCount < 2) {
      const allWithoutCooldown = await this.closetRepository.findCandidateItems({
        userHash,
        occasionEmbedding: embedResult.data,
        formalityRange: input.formalityRange,
        limit: 20,
      });

      const existingIds = new Set(candidates.map((c) => c.id));
      const cooledHeroItems = allWithoutCooldown.filter(
        (c) =>
          (HERO_CATEGORIES as readonly string[]).includes(c.category) &&
          !existingIds.has(c.id),
      );

      // Only pull cooled-down hero items back in if user genuinely has < 2 total items in that category
      const fallbackHeroes: CandidateClosetItem[] = [];
      for (const heroCat of HERO_CATEGORIES) {
        const freshInCat = candidates.filter((c) => c.category === heroCat).length;
        const cooledInCat = cooledHeroItems.filter((c) => c.category === heroCat);
        const totalInCat = freshInCat + cooledInCat.length;
        if (freshInCat === 0 && totalInCat > 0 && totalInCat < 2) {
          fallbackHeroes.push(...cooledInCat);
        }
      }

      if (fallbackHeroes.length > 0) {
        candidates = [...candidates, ...fallbackHeroes];
        cooldownFallbackNote =
          "Only 1 piece saved in this hero slot, so reusing your recently worn item.";
      } else if (candidates.length === 0 && allWithoutCooldown.length > 0) {
        candidates = allWithoutCooldown;
        cooldownFallbackNote =
          "Limited closet items available, so rotating a recently worn piece back in.";
      }
    }

    if (candidates.length === 0) {
      const emptySelection: OutfitSelection = {
        selectedIds: {
          top: null,
          bottom: null,
          dress: null,
          shoes: null,
          outerwear: null,
          accessory: null,
        },
        suggestedLines: [
          "No fresh wardrobe items matched this weather and occasion.",
          "Text a photo of a top, bottom, or shoes to add pieces.",
        ],
        swapOptions: [],
        missingPiece: {
          itemName: "core outfit essentials",
          reason: "Your private closet has no saved items matching this request yet.",
          styleMatchTip: "Send a photo of 1 top, 1 bottom, and shoes to start.",
        },
      };

      const log = await this.closetRepository.logOutfit({
        userHash,
        occasionText: input.occasionText,
        weatherContext,
        itemIds: [],
        selectedItems: [],
        swapOptions: [],
        cardImageUrl: null,
        accepted: null,
      });

      return {
        data: {
          outfitLogId: log.id,
          occasionText: input.occasionText,
          weatherContext,
          selectedItems: [],
          selection: emptySelection,
          candidateCount: 0,
          cooldownFallbackNote: null,
          embedTelemetry: embedResult.telemetry,
        },
        telemetry: {
          model: this.model,
          latencyMs: embedResult.telemetry.latencyMs,
          tokensPerSec: null,
        },
      };
    }

    const grouped = groupCandidatesByCategory(candidates);
    const candidatesById = new Map(candidates.map((c) => [c.id, c]));

    const groupedSummary = Object.fromEntries(
      GARMENT_CATEGORIES.map((cat) => [
        cat,
        grouped[cat].map((item) => ({
          id: item.id,
          sub_type: item.metadata.sub_type,
          colors: item.metadata.colors,
          fabric: item.metadata.fabric,
          formality: item.formality,
          wear_count: item.wearCount,
          last_worn_at: item.lastWornAt ? item.lastWornAt.toISOString() : null,
          weather_tags: item.weatherTags,
          style_tags: item.metadata.style_tags,
          distance: Number(item.distance.toFixed(4)),
        })),
      ]),
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const startedAtMs = performance.now();

    let rawContent: string | null | undefined;
    let responseModel = this.model;
    let completionTokens: number | null = null;

    try {
      const response = await this.client.chat.completions.create(
        {
          model: this.model,
          temperature: 0.25,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "outfit_recommendation",
              strict: true,
              schema: OUTFIT_SELECTION_JSON_SCHEMA as unknown as Record<string, unknown>,
            },
          },
          messages: [
            {
              role: "system",
              content: [
                "You are Fashionista, a crisp, editorial personal stylist.",
                "Select ONE cohesive outfit strictly from the candidate UUIDs provided (top + bottom + shoes + optional outerwear, or dress + shoes + optional outerwear).",
                "NEVER invent item IDs. Use exact UUIDs from the candidate list, or null.",
                "Prefer fresher pieces (lower wear_count, null or older last_worn_at).",
                "Return `suggestedLines`: 2 short strings (max 140 chars TOTAL combined) referencing the actual weather and why these pieces work.",
                "Return `swapOptions`: up to 2 real alternative candidate items (`key`: '1'|'2', `slot`: 'shoes'|'top'|'bottom'|'outerwear', `itemId`, `label`).",
                "Return `missingPiece`: `{ itemName, reason, styleMatchTip }` if a critical weather/occasion piece is missing from the user's closet, else null.",
              ].join(" "),
            },
            {
              role: "user",
              content: JSON.stringify({
                occasion: input.occasionText,
                weather: weatherContext,
                cooldownFallbackNote,
                avoidRecentlySkippedIds: recentlySkippedItemIds,
                externalContext: input.externalContext ?? null,
                candidatesByCategory: groupedSummary,
              }),
            },
          ],
        },
        { signal: controller.signal },
      );

      rawContent = response.choices[0]?.message?.content;
      responseModel = response.model || this.model;
      completionTokens =
        response.usage?.completion_tokens ?? response.usage?.total_tokens ?? null;
    } finally {
      clearTimeout(timer);
    }

    if (!rawContent) {
      throw new Error("Nebius outfit planner returned empty content");
    }

    const parsedSelection = OutfitSelectionSchema.parse(parseJsonContent(rawContent));
    const { selection, selectedItems } = sanitizeSelectionAgainstCandidates(
      parsedSelection,
      candidates,
      candidatesById,
      cooldownFallbackNote,
    );

    if (!selection.missingPiece) {
      selection.missingPiece = evaluateDeterministicMissingPiece({
        selectedOrCapsuleItems: selectedItems,
        weatherTag: weatherContext.weatherTag,
        maxPrecipProb: weatherContext.precipProb,
        occasionText: input.occasionText,
      });
    }

    const llmTelemetry = computeTelemetry({
      model: responseModel,
      startedAtMs,
      tokens: completionTokens,
    });

    const log = await this.closetRepository.logOutfit({
      userHash,
      occasionText: input.occasionText,
      weatherContext,
      itemIds: selectedItems.map((item) => item.id),
      selectedItems: selectedItems.map(toSelectedSnapshot),
      swapOptions: selection.swapOptions,
      cardImageUrl: null,
      accepted: null,
    });

    return {
      data: {
        outfitLogId: log.id,
        occasionText: input.occasionText,
        weatherContext,
        selectedItems,
        selection,
        candidateCount: candidates.length,
        cooldownFallbackNote,
        embedTelemetry: embedResult.telemetry,
      },
      telemetry: llmTelemetry,
    };
  }

  async planTripCapsule(
    input: PlanTripCapsuleInput,
  ): Promise<NebiusResult<TripCapsuleResult>> {
    const userHash = UserHashSchema.parse(input.userHash);
    const days = Math.max(1, Math.min(7, Math.floor(input.days)));

    const forecast: TripWeatherForecast = this.weatherProvider.getTripWeatherForecast
      ? await this.weatherProvider.getTripWeatherForecast(input.city, days)
      : {
          city: input.city,
          days,
          daily: [],
          overallTags: ["mild"],
          minTempC: 15,
          maxTempC: 21,
          maxPrecipProb: 15,
          summary: `${input.city} (${days}d) mild`,
          fallback: true,
        };

    const tripQuery = `${input.text} | ${forecast.summary}`;
    const embedResult = await this.embeddingProvider.embedText(tripQuery);

    const candidates = await this.closetRepository.findCandidateItems({
      userHash,
      occasionEmbedding: embedResult.data,
      limit: 20,
    });

    if (candidates.length === 0) {
      const missingPiece: MissingPiece = {
        itemName: "versatile capsule essentials",
        reason: `No saved wardrobe items found for your ${days}-day ${forecast.city} trip.`,
        styleMatchTip: "Add 2 tops, 2 bottoms, 1 outer layer, and comfortable shoes.",
      };
      const record = await this.closetRepository.logTripCapsule({
        userHash,
        destinationCity: forecast.city,
        days,
        occasionText: input.text,
        weatherForecast: forecast,
        capsuleItemIds: [],
        capsuleItems: [],
        dailyOutfits: [],
        missingPiece,
        packingTip: "Send a couple photos of your go-to pieces to build a capsule.",
        cardImageUrl: null,
      });

      return {
        data: {
          capsuleId: record.id,
          city: forecast.city,
          days,
          occasionText: input.text,
          forecast,
          capsuleItems: [],
          dailyOutfits: [],
          missingPiece,
          packingTip: record.packingTip,
          embedTelemetry: embedResult.telemetry,
        },
        telemetry: {
          model: this.model,
          latencyMs: embedResult.telemetry.latencyMs,
          tokensPerSec: null,
        },
      };
    }

    const grouped = groupCandidatesByCategory(candidates);
    const candidatesById = new Map(candidates.map((c) => [c.id, c]));

    const groupedSummary = Object.fromEntries(
      GARMENT_CATEGORIES.map((cat) => [
        cat,
        grouped[cat].map((item) => ({
          id: item.id,
          sub_type: item.metadata.sub_type,
          colors: item.metadata.colors,
          fabric: item.metadata.fabric,
          formality: item.formality,
          weather_tags: item.weatherTags,
          style_tags: item.metadata.style_tags,
        })),
      ]),
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const startedAtMs = performance.now();

    let rawContent: string | null | undefined;
    let responseModel = this.model;
    let completionTokens: number | null = null;

    try {
      const response = await this.client.chat.completions.create(
        {
          model: this.model,
          temperature: 0.25,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "trip_capsule_plan",
              strict: true,
              schema: TRIP_CAPSULE_JSON_SCHEMA as unknown as Record<string, unknown>,
            },
          },
          messages: [
            {
              role: "system",
              content: [
                "You are Fashionista, an expert minimalist travel stylist.",
                `Select 5-6 versatile capsule pieces from the user's closet (balancing tops, bottoms, shoes, and 1 outer layer) that mix-and-match into ${days} distinct daily outfits.`,
                "NEVER invent item IDs. Only use exact UUIDs from the candidate list.",
                "Every itemId inside dailyOutfits MUST also be in capsuleItemIds.",
                "Populate `missingPiece` ({ itemName, reason, styleMatchTip }) if a key piece for the trip weather/occasion is missing, else null.",
              ].join(" "),
            },
            {
              role: "user",
              content: JSON.stringify({
                tripRequest: input.text,
                days,
                forecast,
                externalContext: input.externalContext ?? null,
                candidatesByCategory: groupedSummary,
              }),
            },
          ],
        },
        { signal: controller.signal },
      );

      rawContent = response.choices[0]?.message?.content;
      responseModel = response.model || this.model;
      completionTokens =
        response.usage?.completion_tokens ?? response.usage?.total_tokens ?? null;
    } finally {
      clearTimeout(timer);
    }

    if (!rawContent) {
      throw new Error("Nebius trip capsule planner returned empty content");
    }

    const parsed = TripCapsuleSelectionSchema.parse(parseJsonContent(rawContent));
    const sanitized = sanitizeTripCapsuleAgainstCandidates(
      parsed,
      days,
      candidates,
      candidatesById,
    );

    const missingPiece =
      sanitized.missingPiece ??
      evaluateDeterministicMissingPiece({
        selectedOrCapsuleItems: sanitized.capsuleItems,
        weatherTag: forecast.overallTags.includes("rain") ? "rain" : forecast.overallTags[0],
        maxPrecipProb: forecast.maxPrecipProb,
        occasionText: input.text,
      });

    const llmTelemetry = computeTelemetry({
      model: responseModel,
      startedAtMs,
      tokens: completionTokens,
    });

    const record = await this.closetRepository.logTripCapsule({
      userHash,
      destinationCity: forecast.city,
      days,
      occasionText: input.text,
      weatherForecast: forecast,
      capsuleItemIds: sanitized.capsuleItems.map((i) => i.id),
      capsuleItems: sanitized.capsuleItems.map(toSelectedSnapshot),
      dailyOutfits: sanitized.dailyOutfits,
      missingPiece,
      packingTip: sanitized.packingTip,
      cardImageUrl: null,
    });

    return {
      data: {
        capsuleId: record.id,
        city: forecast.city,
        days,
        occasionText: input.text,
        forecast,
        capsuleItems: sanitized.capsuleItems,
        dailyOutfits: sanitized.dailyOutfits,
        missingPiece,
        packingTip: sanitized.packingTip,
        embedTelemetry: embedResult.telemetry,
      },
      telemetry: llmTelemetry,
    };
  }
}
