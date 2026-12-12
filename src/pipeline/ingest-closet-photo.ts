import crypto from "node:crypto";
import { buildCanonicalSearchText } from "../ai/vision-tagger.js";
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
 * Orchestrates multi-item wardrobe ingestion:
 * Vision split -> per-item crop & cutout -> upload PNG -> canonical text -> Nebius embedding -> transactional INSERT.
 */
export async function ingestClosetPhoto(
  input: IngestClosetPhotoInput,
  deps: IngestClosetPhotoDeps,
): Promise<IngestClosetPhotoResult> {
  const userHash = UserHashSchema.parse(input.userHash);
  const { imageBuffer, mimeType, sourceImageUrl } = await resolveImageBuffer(input);

  const visionResult = await deps.visionTagger.detectGarments({
    imageBuffer,
    mimeType,
  });

  const photoId = input.photoId || crypto.randomUUID();
  const embedTelemetries: NebiusTelemetry[] = [];
  const preparedItems: NewClosetItem[] = [];

  for (let idx = 0; idx < visionResult.data.items.length; idx++) {
    const detected = visionResult.data.items[idx]!;
    const key = `${userHash}/${photoId}-${idx}-${detected.category}.png`;

    const cutout = await deps.cutoutProcessor.processGarmentCutout({
      imageBuffer,
      bbox: detected.bbox,
      key,
    });

    const searchText = buildCanonicalSearchText(detected);
    const embedResult = await deps.embeddingProvider.embedText(searchText);
    embedTelemetries.push(embedResult.telemetry);

    preparedItems.push({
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
    });
  }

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
