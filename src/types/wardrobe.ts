import { z } from "zod";

export const GARMENT_CATEGORIES = [
  "top",
  "bottom",
  "shoes",
  "outerwear",
  "dress",
  "accessory",
] as const;

export type GarmentCategory = (typeof GARMENT_CATEGORIES)[number];

export const SWAP_SLOTS = ["shoes", "top", "bottom", "outerwear"] as const;
export type SwapSlot = (typeof SWAP_SLOTS)[number];

export const WEATHER_TAGS = ["hot", "warm", "mild", "cold", "rain"] as const;
export type WeatherTag = (typeof WEATHER_TAGS)[number];

export const UserHashSchema = z
  .string()
  .regex(/^u_[0-9a-f]{24}$/, "user_hash must match u_<24-char-hex>");

export const BboxSchema = z
  .tuple([
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
  ])
  .refine(([ymin, xmin, ymax, xmax]) => ymax > ymin && xmax > xmin, {
    message: "bbox must satisfy ymax > ymin and xmax > xmin",
  });

export type Bbox = z.infer<typeof BboxSchema>;

export const DetectedGarmentSchema = z.object({
  category: z.enum(GARMENT_CATEGORIES),
  sub_type: z.string().trim().min(1),
  colors: z.array(z.string().trim().min(1)).min(1),
  pattern: z.string().trim().min(1),
  fabric: z.string().trim().min(1),
  formality: z.number().int().min(1).max(5),
  weather_tags: z.array(z.string().trim().min(1)).min(1),
  style_tags: z.array(z.string().trim().min(1)).min(1),
  bbox: BboxSchema,
});

export type DetectedGarment = z.infer<typeof DetectedGarmentSchema>;

export const VisionDetectionOutputSchema = z.object({
  items: z.array(DetectedGarmentSchema).min(1),
});

export type VisionDetectionOutput = z.infer<typeof VisionDetectionOutputSchema>;

export interface NebiusTelemetry {
  model: string;
  latencyMs: number;
  tokensPerSec: number | null;
}

export interface NebiusResult<T> {
  data: T;
  telemetry: NebiusTelemetry;
}

export interface StorageProvider {
  uploadCutout(buffer: Buffer, key: string): Promise<string>;
}

export interface BackgroundRemover {
  removeBackground(buffer: Buffer): Promise<Buffer>;
}

export interface PixelCropBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CutoutResult {
  cutoutUrl: string;
  cutoutBuffer: Buffer;
  cropBox: PixelCropBox;
}

export interface CutoutProcessor {
  processGarmentCutout(params: {
    imageBuffer: Buffer;
    bbox: Bbox;
    key: string;
  }): Promise<CutoutResult>;
}

export interface VisionTagInput {
  imageBuffer?: Buffer;
  imageUrl?: string;
  mimeType?: string;
}

export interface VisionTagger {
  detectGarments(input: VisionTagInput): Promise<NebiusResult<VisionDetectionOutput>>;
}

export interface EmbeddingProvider {
  embedText(text: string): Promise<NebiusResult<number[]>>;
}

export interface ClosetItemMetadata {
  sub_type: string;
  colors: string[];
  pattern: string;
  fabric: string;
  style_tags: string[];
  bbox: Bbox;
  [key: string]: unknown;
}

export interface NewClosetItem {
  userHash: string;
  sourceImageUrl: string;
  cutoutImageUrl: string;
  category: GarmentCategory;
  formality: number;
  weatherTags: string[];
  metadata: ClosetItemMetadata;
  searchText: string;
  embedding: number[];
  visualEmbedding?: number[] | null;
}

export interface ClosetItemRecord extends NewClosetItem {
  id: string;
  wearCount: number;
  lastWornAt: Date | null;
  createdAt: Date;
}

export interface CandidateClosetItem extends ClosetItemRecord {
  distance: number;
}

export interface CandidateItemQuery {
  userHash: string;
  occasionEmbedding: number[];
  formalityRange?: [number, number];
  weatherTag?: string;
  excludeRecentlyWornDays?: number;
  limit?: number;
}

export interface WeatherContext {
  city?: string;
  tempC?: number;
  feelsLikeC?: number;
  precipProb?: number;
  conditionLabel?: string;
  condition?: string;
  weatherTag?: WeatherTag | string;
  summary?: string;
  fallback?: boolean;
}

export interface SelectedOutfitItemSnapshot {
  id: string;
  category: GarmentCategory;
  sub_type: string;
  colors: string[];
  cutoutImageUrl: string;
  sourceImageUrl: string;
  formality: number;
}

export const SwapOptionSchema = z.object({
  key: z.enum(["1", "2"]),
  slot: z.enum(SWAP_SLOTS),
  itemId: z.string().uuid(),
  label: z.string().trim().min(1),
});

export type SwapOption = z.infer<typeof SwapOptionSchema>;

export interface NewOutfitLog {
  userHash: string;
  occasionText: string;
  weatherContext?: WeatherContext;
  itemIds: string[];
  selectedItems?: SelectedOutfitItemSnapshot[];
  swapOptions?: SwapOption[];
  cardImageUrl?: string | null;
  accepted?: boolean | null;
}

export interface OutfitLogRecord {
  id: string;
  userHash: string;
  occasionText: string;
  weatherContext: WeatherContext;
  itemIds: string[];
  selectedItems: SelectedOutfitItemSnapshot[];
  swapOptions: SwapOption[];
  cardImageUrl: string | null;
  accepted: boolean | null;
  createdAt: Date;
}

export interface UpdateOutfitSwapInput {
  outfitLogId: string;
  userHash: string;
  itemIds: string[];
  selectedItems: SelectedOutfitItemSnapshot[];
  swapOptions: SwapOption[];
  cardImageUrl: string;
}

export interface NewConversationTurn {
  userHash: string;
  direction: "in" | "out";
  redactedText: string;
  mediaCount?: number;
  latencyMs?: number;
}

export interface ClosetRepository {
  insertItemsTransactionally(items: NewClosetItem[]): Promise<ClosetItemRecord[]>;
  findCandidateItems(query: CandidateItemQuery): Promise<CandidateClosetItem[]>;
  logOutfit(log: NewOutfitLog): Promise<OutfitLogRecord>;
  logConversationTurn?(turn: NewConversationTurn): Promise<void>;
  getLatestOutfitLog(userHash: string): Promise<OutfitLogRecord | null>;
  updateOutfitLogSwap(input: UpdateOutfitSwapInput): Promise<OutfitLogRecord>;
  updateOutfitCardUrl(
    outfitLogId: string,
    userHash: string,
    cardImageUrl: string,
  ): Promise<void>;
  markOutfitWorn(params: {
    outfitLogId: string;
    userHash: string;
    itemIds: string[];
  }): Promise<void>;
  getItemsByIds(userHash: string, itemIds: string[]): Promise<ClosetItemRecord[]>;
}

export const OutfitSelectionSchema = z.object({
  selectedIds: z.object({
    top: z.string().uuid().nullable().optional(),
    bottom: z.string().uuid().nullable().optional(),
    dress: z.string().uuid().nullable().optional(),
    shoes: z.string().uuid().nullable().optional(),
    outerwear: z.string().uuid().nullable().optional(),
    accessory: z.string().uuid().nullable().optional(),
  }),
  suggestedLines: z.tuple([z.string().trim().min(1), z.string().trim().min(1)]),
  swapOptions: z.array(SwapOptionSchema).max(2),
  missingPiece: z.string().nullable().optional(),
});

export type OutfitSelection = z.infer<typeof OutfitSelectionSchema>;

export interface RecommendOutfitInput {
  userHash: string;
  occasionText: string;
  defaultCity?: string;
  externalContext?: Record<string, unknown> | null;
  weatherContext?: WeatherContext;
  formalityRange?: [number, number];
  excludeRecentlyWornDays?: number;
}

export interface OutfitRecommendationResult {
  outfitLogId: string;
  occasionText: string;
  weatherContext: WeatherContext;
  selectedItems: CandidateClosetItem[];
  selection: OutfitSelection;
  candidateCount: number;
  embedTelemetry: NebiusTelemetry;
}

export interface OutfitPlanner {
  recommendOutfit(
    input: RecommendOutfitInput,
  ): Promise<NebiusResult<OutfitRecommendationResult>>;
}
