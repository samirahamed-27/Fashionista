import {
  OpenMeteoWeatherProvider,
  extractOccasionAndCity,
  type WeatherProvider,
} from "../services/weather.js";
import {
  GARMENT_CATEGORIES,
  OutfitCriticOutputSchema,
  UserHashSchema,
  type ClosetItemRecord,
  type ClosetRepository,
  type CompareOutfitInput,
  type CompareOutfitResult,
  type NebiusResult,
  type OutfitCritic,
  type OutfitCriticOutput,
  type OutfitImprovement,
  type SelectedOutfitItemSnapshot,
  type WeatherContext,
} from "../types/wardrobe.js";
import {
  computeTelemetry,
  createNebiusClient,
  parseJsonContent,
  type OpenAICompatibleClient,
} from "./nebius-client.js";

export const OUTFIT_CRITIC_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "detectedOutfit",
    "score",
    "whatWorks",
    "improvements",
    "improvedOutfitIds",
    "missingPiece",
  ],
  properties: {
    detectedOutfit: {
      type: "object",
      additionalProperties: false,
      required: ["summary", "pieces", "formality"],
      properties: {
        summary: { type: "string" },
        pieces: {
          type: "array",
          minItems: 1,
          items: { type: "string" },
        },
        formality: { type: "integer", minimum: 1, maximum: 5 },
      },
    },
    score: { type: "integer", minimum: 1, maximum: 10 },
    whatWorks: { type: "string" },
    improvements: {
      type: "array",
      minItems: 1,
      maxItems: 2,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["slot", "currentPiece", "suggestedItemId", "suggestionText"],
        properties: {
          slot: { type: "string", enum: [...GARMENT_CATEGORIES] },
          currentPiece: { type: "string" },
          suggestedItemId: { type: ["string", "null"] },
          suggestionText: { type: "string" },
        },
      },
    },
    improvedOutfitIds: {
      type: "array",
      maxItems: 6,
      items: { type: "string" },
    },
    missingPiece: {
      type: ["object", "null"],
      additionalProperties: false,
      required: ["itemName", "reason", "styleMatchTip"],
      properties: {
        itemName: { type: "string" },
        reason: { type: "string" },
        styleMatchTip: { type: "string" },
      },
    },
  },
} as const;

function resolvePhotoUrl(input: CompareOutfitInput): string {
  if (input.imageBuffer) {
    const mime = input.mimeType || "image/jpeg";
    return `data:${mime};base64,${input.imageBuffer.toString("base64")}`;
  }
  if (input.imageUrl) {
    return input.imageUrl;
  }
  throw new Error("OutfitCritic requires either imageBuffer or imageUrl");
}

function toSnapshot(item: ClosetItemRecord): SelectedOutfitItemSnapshot {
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

function sanitizeCritiqueAgainstCloset(
  raw: OutfitCriticOutput,
  closetById: Map<string, ClosetItemRecord>,
): {
  improvements: OutfitImprovement[];
  improvedOutfitIds: string[];
  improvedItems: SelectedOutfitItemSnapshot[];
} {
  const improvements: OutfitImprovement[] = raw.improvements.map((imp) => {
    const validTarget =
      imp.suggestedItemId && closetById.has(imp.suggestedItemId)
        ? imp.suggestedItemId
        : null;
    return {
      ...imp,
      suggestedItemId: validTarget,
    };
  });

  const seen = new Set<string>();
  const improvedItems: SelectedOutfitItemSnapshot[] = [];
  const improvedOutfitIds: string[] = [];

  for (const id of raw.improvedOutfitIds) {
    const item = closetById.get(id);
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      improvedOutfitIds.push(item.id);
      improvedItems.push(toSnapshot(item));
    }
  }

  // Ensure any suggested upgrade item from the closet appears on the improved flat-lay
  for (const imp of improvements) {
    if (imp.suggestedItemId && !seen.has(imp.suggestedItemId)) {
      const item = closetById.get(imp.suggestedItemId);
      if (item && improvedItems.length < 6) {
        seen.add(item.id);
        improvedOutfitIds.push(item.id);
        improvedItems.push(toSnapshot(item));
      }
    }
  }

  return {
    improvements,
    improvedOutfitIds,
    improvedItems,
  };
}

export class NebiusOutfitCritic implements OutfitCritic {
  private readonly client: OpenAICompatibleClient;
  private readonly model: string;
  private readonly closetRepository: ClosetRepository;
  private readonly weatherProvider: WeatherProvider;
  private readonly timeoutMs: number;

  constructor(options: {
    closetRepository: ClosetRepository;
    weatherProvider?: WeatherProvider;
    client?: OpenAICompatibleClient;
    model?: string;
    timeoutMs?: number;
  }) {
    this.closetRepository = options.closetRepository;
    this.weatherProvider = options.weatherProvider ?? new OpenMeteoWeatherProvider();
    this.timeoutMs = options.timeoutMs ?? 6000;

    if (options.client && options.model) {
      this.client = options.client;
      this.model = options.model;
    } else {
      const { client, config } = createNebiusClient();
      this.client = options.client ?? client;
      this.model = options.model ?? config.visionModelId;
    }
  }

  async compareAndImprove(
    input: CompareOutfitInput,
  ): Promise<NebiusResult<CompareOutfitResult>> {
    const userHash = UserHashSchema.parse(input.userHash);
    const photoUrl = resolvePhotoUrl(input);

    const parsedOccasion = extractOccasionAndCity(
      input.occasionText || "",
      input.defaultCity,
    );

    const hasWeatherTarget = Boolean(parsedOccasion.city || input.occasionText?.trim());
    const [weatherContext, allClosetItems] = await Promise.all([
      hasWeatherTarget
        ? this.weatherProvider.getWeatherContext(
            parsedOccasion.city ?? "San Francisco",
            parsedOccasion.dateOffsetDays,
          )
        : Promise.resolve<WeatherContext>({
            city: "Local",
            tempC: 20,
            conditionLabel: "Mild",
            weatherTag: "mild",
          }),
      this.closetRepository.getAllUserItems(userHash),
    ]);

    const closetPool = allClosetItems.slice(0, 30);
    const closetById = new Map(closetPool.map((item) => [item.id, item]));

    const closetSummary = closetPool.map((item) => ({
      id: item.id,
      category: item.category,
      sub_type: item.metadata.sub_type,
      colors: item.metadata.colors,
      fabric: item.metadata.fabric,
      formality: item.formality,
      weather_tags: item.weatherTags,
    }));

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
          temperature: 0.2,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "outfit_critic_comparison",
              strict: true,
              schema: OUTFIT_CRITIC_JSON_SCHEMA as unknown as Record<string, unknown>,
            },
          },
          messages: [
            {
              role: "system",
              content: [
                "You are Fashionista's expert Outfit Critic.",
                "Analyze what the user is currently wearing in the uploaded photo, rate it 1-10 (`score`), write 1 crisp line for `whatWorks`, and compare it against their Saved Closet items.",
                "Suggest 1-2 concrete `improvements` referencing REAL UUIDs from their Saved Closet (`suggestedItemId`), or set `suggestedItemId: null` and populate `missingPiece` if their closet lacks the upgrade.",
                "Populate `improvedOutfitIds` with real UUIDs from their Saved Closet for an upgraded look (or empty array if closet is empty).",
                "NEVER invent item UUIDs.",
              ].join(" "),
            },
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    occasionOrNote: input.occasionText || "general outfit check",
                    weather: weatherContext,
                    savedClosetItems: closetSummary,
                  }),
                },
                {
                  type: "image_url",
                  image_url: { url: photoUrl },
                },
              ],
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
      throw new Error("Nebius OutfitCritic returned empty content");
    }

    const validated = OutfitCriticOutputSchema.parse(parseJsonContent(rawContent));
    const sanitized = sanitizeCritiqueAgainstCloset(validated, closetById);

    const telemetry = computeTelemetry({
      model: responseModel,
      startedAtMs,
      tokens: completionTokens,
    });

    return {
      data: {
        detectedOutfit: validated.detectedOutfit,
        score: validated.score,
        whatWorks: validated.whatWorks,
        improvements: sanitized.improvements,
        improvedItems: sanitized.improvedItems,
        improvedOutfitIds: sanitized.improvedOutfitIds,
        missingPiece: validated.missingPiece ?? null,
        weatherContext,
      },
      telemetry,
    };
  }
}
