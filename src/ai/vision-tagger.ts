import {
  GARMENT_CATEGORIES,
  VisionDetectionOutputSchema,
  type DetectedGarment,
  type NebiusResult,
  type VisionDetectionOutput,
  type VisionTagInput,
  type VisionTagger,
} from "../types/wardrobe.js";
import {
  computeTelemetry,
  createNebiusClient,
  parseJsonContent,
  type OpenAICompatibleClient,
} from "./nebius-client.js";

const FORMALITY_LABELS: Record<number, string> = {
  1: "loungewear / athletic",
  2: "casual everyday",
  3: "smart casual",
  4: "business / cocktail",
  5: "formal / black tie",
};

/**
 * Convert a detected garment metadata object into a deterministic, rich canonical
 * string for dense semantic vector embedding.
 */
export function buildCanonicalSearchText(item: Omit<DetectedGarment, "bbox">): string {
  const colors = item.colors.map((c) => c.trim().toLowerCase()).join(", ");
  const weather = item.weather_tags.map((w) => w.trim().toLowerCase()).join(", ");
  const styles = item.style_tags.map((s) => s.trim().toLowerCase()).join(", ");
  const formalityDesc = FORMALITY_LABELS[item.formality] ?? "casual";

  return [
    `${item.category}: ${item.sub_type.trim()}`,
    `colors: ${colors}`,
    `pattern: ${item.pattern.trim().toLowerCase()}`,
    `fabric: ${item.fabric.trim().toLowerCase()}`,
    `formality: ${item.formality}/5 (${formalityDesc})`,
    `weather: ${weather}`,
    `style: ${styles}`,
  ].join(" | ");
}

export const VISION_DETECTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "category",
          "sub_type",
          "colors",
          "pattern",
          "fabric",
          "formality",
          "weather_tags",
          "style_tags",
          "bbox",
        ],
        properties: {
          category: {
            type: "string",
            enum: [...GARMENT_CATEGORIES],
          },
          sub_type: { type: "string" },
          colors: {
            type: "array",
            minItems: 1,
            items: { type: "string" },
          },
          pattern: { type: "string" },
          fabric: { type: "string" },
          formality: {
            type: "integer",
            minimum: 1,
            maximum: 5,
          },
          weather_tags: {
            type: "array",
            minItems: 1,
            items: { type: "string" },
          },
          style_tags: {
            type: "array",
            minItems: 1,
            items: { type: "string" },
          },
          bbox: {
            type: "array",
            minItems: 4,
            maxItems: 4,
            items: {
              type: "number",
              minimum: 0,
              maximum: 1,
            },
          },
        },
      },
    },
  },
} as const;

function normalizeVlmBboxes(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || !("items" in raw)) return raw;
  const obj = raw as { items?: unknown };
  if (!Array.isArray(obj.items)) return raw;

  return {
    ...obj,
    items: obj.items.map((item) => {
      if (!item || typeof item !== "object" || !("bbox" in item)) return item;
      const rec = item as { bbox?: unknown };
      if (
        Array.isArray(rec.bbox) &&
        rec.bbox.length === 4 &&
        rec.bbox.every((n) => typeof n === "number" && n >= 0 && n <= 1000) &&
        rec.bbox.some((n) => typeof n === "number" && n > 1)
      ) {
        return {
          ...rec,
          bbox: rec.bbox.map((n) => Number((Number(n) / 1000).toFixed(4))),
        };
      }
      return item;
    }),
  };
}

function resolveImageUrl(input: VisionTagInput): string {
  if (input.imageBuffer) {
    const mime = input.mimeType || "image/jpeg";
    return `data:${mime};base64,${input.imageBuffer.toString("base64")}`;
  }
  if (input.imageUrl) {
    return input.imageUrl;
  }
  throw new Error("VisionTagger requires either imageBuffer or imageUrl");
}

export class NebiusVisionTagger implements VisionTagger {
  private readonly client: OpenAICompatibleClient;
  private readonly model: string;

  constructor(options?: {
    client?: OpenAICompatibleClient;
    model?: string;
  }) {
    if (options?.client && options?.model) {
      this.client = options.client;
      this.model = options.model;
    } else {
      const { client, config } = createNebiusClient();
      this.client = options?.client ?? client;
      this.model = options?.model ?? config.visionModelId;
    }
  }

  async detectGarments(
    input: VisionTagInput,
  ): Promise<NebiusResult<VisionDetectionOutput>> {
    const imageUrl = resolveImageUrl(input);
    const startedAtMs = performance.now();

    const response = await this.client.chat.completions.create({
      model: this.model,
      temperature: 0.1,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "wardrobe_garment_detection",
          strict: true,
          schema: VISION_DETECTION_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "You are a precision fashion garment detector.",
            "Detect EVERY distinct clothing item, footwear, outerwear, dress, or accessory visible in the photo.",
            "Return strict JSON matching the schema.",
            "bbox MUST be normalized [ymin, xmin, ymax, xmax] with values in [0, 1] relative to image height and width.",
            "formality is an integer 1 (gym/lounge) to 5 (black tie).",
          ].join(" "),
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Identify all wearable items in this wardrobe photo with normalized bounding boxes and styling metadata.",
            },
            {
              type: "image_url",
              image_url: { url: imageUrl },
            },
          ],
        },
      ],
    });

    const rawContent = response.choices[0]?.message?.content;
    if (!rawContent) {
      throw new Error("Nebius Vision model returned empty content");
    }

    const parsedJson = normalizeVlmBboxes(parseJsonContent(rawContent));
    const validated = VisionDetectionOutputSchema.parse(parsedJson);

    const telemetry = computeTelemetry({
      model: response.model || this.model,
      startedAtMs,
      tokens: response.usage?.completion_tokens ?? response.usage?.total_tokens ?? null,
    });

    return {
      data: validated,
      telemetry,
    };
  }
}
