import {
  OpenMeteoWeatherProvider,
  extractOccasionAndCity,
  type WeatherProvider,
} from "../services/weather.js";
import {
  GARMENT_CATEGORIES,
  OutfitSelectionSchema,
  SWAP_SLOTS,
  UserHashSchema,
  type CandidateClosetItem,
  type ClosetRepository,
  type EmbeddingProvider,
  type GarmentCategory,
  type NebiusResult,
  type OutfitPlanner,
  type OutfitRecommendationResult,
  type OutfitSelection,
  type RecommendOutfitInput,
  type SelectedOutfitItemSnapshot,
  type SwapOption,
  type SwapSlot,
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
    missingPiece: { type: ["string", "null"] },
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

  // Validate LLM-proposed swap options strictly against candidate pool & non-selected IDs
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

  // Deterministically fill up to 2 valid swaps if alternative candidates exist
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

  return {
    selection: {
      selectedIds,
      suggestedLines: clampStylistLines(rawSelection.suggestedLines, 140),
      swapOptions: validSwaps,
      missingPiece: rawSelection.missingPiece ?? null,
    },
    selectedItems,
  };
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

    const embedResult = await this.embeddingProvider.embedText(occasionQuery);
    const excludeDays = input.excludeRecentlyWornDays ?? 2;

    let candidates = await this.closetRepository.findCandidateItems({
      userHash,
      occasionEmbedding: embedResult.data,
      formalityRange: input.formalityRange,
      weatherTag: weatherContext.weatherTag,
      excludeRecentlyWornDays: excludeDays,
      limit: 20,
    });

    // If strict weatherTag filtered down to < 2 items, relax weatherTag while keeping recently-worn exclusion
    if (candidates.length < 2 && weatherContext.weatherTag) {
      const relaxed = await this.closetRepository.findCandidateItems({
        userHash,
        occasionEmbedding: embedResult.data,
        formalityRange: input.formalityRange,
        excludeRecentlyWornDays: excludeDays,
        limit: 20,
      });
      if (relaxed.length > candidates.length) {
        candidates = relaxed;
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
        missingPiece: "core outfit pieces (top, bottom, and shoes)",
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
                "Return `suggestedLines`: 2 short strings (max 140 chars TOTAL combined) referencing the actual weather and why these pieces work.",
                "Return `swapOptions`: up to 2 real alternative candidate items (`key`: '1'|'2', `slot`: 'shoes'|'top'|'bottom'|'outerwear', `itemId`, `label`).",
                "Return `missingPiece`: optional short suggestion if a key wardrobe piece is missing, else null.",
              ].join(" "),
            },
            {
              role: "user",
              content: JSON.stringify({
                occasion: input.occasionText,
                weather: weatherContext,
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
    );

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
        embedTelemetry: embedResult.telemetry,
      },
      telemetry: llmTelemetry,
    };
  }
}
