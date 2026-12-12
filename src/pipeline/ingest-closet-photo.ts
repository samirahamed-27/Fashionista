import crypto from "node:crypto";
import { buildCanonicalSearchText } from "../ai/vision-tagger.js";
import { decodeUprightImage } from "../media/cutout-processor.js";
import {
  UserHashSchema,
  type ClosetItemRecord,
  type ClosetRepository,
  type CutoutProcessor,
  type EmbeddingProvider,
  type NebiusTelemetry,
  type NewClosetItem,
  type VisionTagger,
} from "../types/wardrobe.js";

export interface IngestClosetPhotoInput {
  userHash: string;
  imageBuffer?: Buffer;
  imageUrl?: string;
  mimeType?: string;
  sourceImageUrl?: string;
  photoId?: string;
  fetchImpl?: typeof fetch;
}

export interface IngestClosetPhotoResult {
  userHash: string;
  sourceImageUrl: string;
  items: ClosetItemRecord[];
  deduplicated?: boolean;
  telemetry: {
    vision: NebiusTelemetry;
    embeddings: NebiusTelemetry[];
  };
}

async function resolveImageBuffer(
  input: IngestClosetPhotoInput,
): Promise<{ imageBuffer: Buffer; mimeType: string; sourceImageUrl: string }> {
  if (input.imageBuffer) {
    const digest = crypto.createHash("sha256").update(input.imageBuffer).digest("hex").slice(0, 16);
    return {
      imageBuffer: input.imageBuffer,
      mimeType: input.mimeType || "image/jpeg",
      sourceImageUrl: input.sourceImageUrl || input.imageUrl || `inline://sha256-${digest}`,
    };
  }

  if (input.imageUrl) {
    const fetchFn = input.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetchFn(input.imageUrl, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Failed to fetch source image (${res.status}): ${input.imageUrl}`);
      }
      const arr = await res.arrayBuffer();
      const contentType = res.headers.get("content-type")?.split(";")[0]?.trim() || "image/jpeg";
      return {
        imageBuffer: Buffer.from(arr),
        mimeType: input.mimeType || contentType,
        sourceImageUrl: input.sourceImageUrl || input.imageUrl,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error("ingestClosetPhoto requires either imageBuffer or imageUrl");
}

export interface IngestClosetPhotoDeps {
  visionTagger: VisionTagger;
  cutoutProcessor: CutoutProcessor;
  embeddingProvider: EmbeddingProvider;
  closetRepository: ClosetRepository;
}

/**
 * Orchestrates multi-item wardrobe ingestion with single EXIF decode and parallel
 * per-item cutout + Nebius embedding, followed by transactional INSERT.
 */
export async function ingestClosetPhoto(
  input: IngestClosetPhotoInput,
  deps: IngestClosetPhotoDeps,
): Promise<IngestClosetPhotoResult> {
  const userHash = UserHashSchema.parse(input.userHash);
  const { imageBuffer, mimeType, sourceImageUrl } = await resolveImageBuffer(input);

  // Deduplicate identical photo uploads per user so webhook retries never duplicate items
  if (deps.closetRepository.findItemsBySourceUrl) {
    const existing = await deps.closetRepository.findItemsBySourceUrl(
      userHash,
      sourceImageUrl,
    );
    if (existing.length > 0) {
      return {
        userHash,
        sourceImageUrl,
        items: existing,
        deduplicated: true,
        telemetry: {
          vision: { model: "deduped-cache", latencyMs: 1, tokensPerSec: null },
          embeddings: [],
        },
      };
    }
  }

  // Decode upright image concurrently with Vision VLM detection
  const [visionResult, preRotated] = await Promise.all([
    deps.visionTagger.detectGarments({
      imageBuffer,
      mimeType,
    }),
    decodeUprightImage(imageBuffer).catch(() => undefined),
  ]);

  const photoId = input.photoId || crypto.randomUUID();

  // Process every detected garment cutout and embedding concurrently
  const itemResults = await Promise.all(
    visionResult.data.items.map(async (detected, idx) => {
      const key = `${userHash}/${photoId}-${idx}-${detected.category}.png`;
      const searchText = buildCanonicalSearchText(detected);

      const [cutout, embedResult] = await Promise.all([
        deps.cutoutProcessor.processGarmentCutout({
          imageBuffer,
          bbox: detected.bbox,
          key,
          preRotated,
        }),
        deps.embeddingProvider.embedText(searchText),
      ]);

      const prepared: NewClosetItem = {
        userHash,
        sourceImageUrl,
        cutoutImageUrl: cutout.cutoutUrl,
        category: detected.category,
        formality: detected.formality,
        weatherTags: detected.weather_tags.map((t) => t.trim().toLowerCase()),
        metadata: {
          sub_type: detected.sub_type,
          colors: detected.colors,
          pattern: detected.pattern,
          fabric: detected.fabric,
          style_tags: detected.style_tags,
          bbox: detected.bbox,
        },
        searchText,
        embedding: embedResult.data,
        visualEmbedding: null,
      };

      return { prepared, embedTelemetry: embedResult.telemetry };
    }),
  );

  const preparedItems = itemResults.map((r) => r.prepared);
  const embedTelemetries = itemResults.map((r) => r.embedTelemetry);

  const inserted = await deps.closetRepository.insertItemsTransactionally(preparedItems);

  return {
    userHash,
    sourceImageUrl,
    items: inserted,
    telemetry: {
      vision: visionResult.telemetry,
      embeddings: embedTelemetries,
    },
  };
}
