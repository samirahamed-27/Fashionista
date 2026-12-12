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

export const HERO_CATEGORIES = ["top", "dress", "outerwear"] as const;
export type HeroCategory = (typeof HERO_CATEGORIES)[number];

export const SWAP_SLOTS = ["shoes", "top", "bottom", "outerwear"] as const;
export type SwapSlot = (typeof SWAP_SLOTS)[number];

export const WEATHER_TAGS = ["hot", "warm", "mild", "cold", "rain"] as const;
export type WeatherTag = (typeof WEATHER_TAGS)[number];

export const PHOTO_MODES = ["auto", "ingest", "compare"] as const;
export type PhotoMode = (typeof PHOTO_MODES)[number];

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
    preRotated?: { data: Buffer; width: number; height: number };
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

export interface VisualEmbeddingProvider {
  embedImage(input: {
    imageBuffer?: Buffer;
    imageUrl?: string;
  }): Promise<NebiusResult<number[]>>;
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
  heroCooldownDays?: number;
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

export interface TripDayForecast {
  day: number;
  date: string;
  tempMinC: number;
  tempMaxC: number;
  precipProb: number;
  conditionLabel: string;
  weatherTag: WeatherTag;
}

export interface TripWeatherForecast {
  city: string;
  days: number;
  daily: TripDayForecast[];
  overallTags: WeatherTag[];
  minTempC: number;
  maxTempC: number;
  maxPrecipProb: number;
  summary: string;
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

export const MissingPieceSchema = z.object({
  itemName: z.string().trim().min(1),
  reason: z.string().trim().min(1),
  styleMatchTip: z.string().trim().min(1),
});

export type MissingPiece = z.infer<typeof MissingPieceSchema>;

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

export const TripDayOutfitSchema = z.object({
  day: z.number().int().min(1).max(7),
  label: z.string().trim().min(1),
  itemIds: z.array(z.string().uuid()).min(1),
});

export type TripDayOutfit = z.infer<typeof TripDayOutfitSchema>;

export const TripCapsuleSelectionSchema = z.object({
  capsuleItemIds: z.array(z.string().uuid()).min(1).max(6),
  dailyOutfits: z.array(TripDayOutfitSchema).min(1).max(7),
  missingPiece: MissingPieceSchema.nullable().optional(),
  packingTip: z.string().trim().min(1),
});

export type TripCapsuleSelection = z.infer<typeof TripCapsuleSelectionSchema>;

export interface NewTripCapsule {
  userHash: string;
  destinationCity: string;
  days: number;
  occasionText: string;
  weatherForecast: TripWeatherForecast;
  capsuleItemIds: string[];
  capsuleItems: SelectedOutfitItemSnapshot[];
  dailyOutfits: TripDayOutfit[];
  missingPiece: MissingPiece | null;
  packingTip: string;
  cardImageUrl?: string | null;
}

export interface TripCapsuleRecord extends NewTripCapsule {
  id: string;
  createdAt: Date;
}

export interface ProPassRecord {
  id: string;
  userHash: string;
  stripeSessionId: string;
  amountCents: number;
  createdAt: Date;
}

export interface ProClosetAudit {
  totalItems: number;
  byCategory: Record<GarmentCategory, number>;
  formalitySpread: Record<number, number>;
  weatherCoverage: string[];
  topGaps: string[];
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
  markOutfitSkipped?(params: {
    outfitLogId: string;
    userHash: string;
  }): Promise<void>;
  findVisuallySimilarItems?(params: {
    userHash: string;
    visualEmbedding: number[];
    limit?: number;
  }): Promise<CandidateClosetItem[]>;
  getItemsByIds(userHash: string, itemIds: string[]): Promise<ClosetItemRecord[]>;
  findItemsBySourceUrl?(
    userHash: string,
    sourceImageUrl: string,
  ): Promise<ClosetItemRecord[]>;
  getAllUserItems(userHash: string): Promise<ClosetItemRecord[]>;
  logTripCapsule(capsule: NewTripCapsule): Promise<TripCapsuleRecord>;
  updateTripCapsuleCardUrl(
    capsuleId: string,
    userHash: string,
    cardImageUrl: string,
  ): Promise<void>;
  recordProPass(params: {
    userHash: string;
    stripeSessionId: string;
    amountCents: number;
  }): Promise<ProPassRecord>;
  hasProPass(userHash: string): Promise<boolean>;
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
  missingPiece: MissingPieceSchema.nullable().optional(),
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
  cooldownFallbackNote: string | null;
  embedTelemetry: NebiusTelemetry;
}

export interface PlanTripCapsuleInput {
  userHash: string;
  text: string;
  days: number;
  city: string;
  externalContext?: Record<string, unknown> | null;
}

export interface TripCapsuleResult {
  capsuleId: string;
  city: string;
  days: number;
  occasionText: string;
  forecast: TripWeatherForecast;
  capsuleItems: CandidateClosetItem[];
  dailyOutfits: TripDayOutfit[];
  missingPiece: MissingPiece | null;
  packingTip: string;
  embedTelemetry: NebiusTelemetry;
}

export interface OutfitPlanner {
  recommendOutfit(
    input: RecommendOutfitInput,
  ): Promise<NebiusResult<OutfitRecommendationResult>>;
  planTripCapsule?(
    input: PlanTripCapsuleInput,
  ): Promise<NebiusResult<TripCapsuleResult>>;
}

export const OutfitImprovementSchema = z.object({
  slot: z.enum(GARMENT_CATEGORIES),
  currentPiece: z.string().trim().min(1),
  suggestedItemId: z.string().uuid().nullable(),
  suggestionText: z.string().trim().min(1),
});

export type OutfitImprovement = z.infer<typeof OutfitImprovementSchema>;

export const OutfitCriticOutputSchema = z.object({
  detectedOutfit: z.object({
    summary: z.string().trim().min(1),
    pieces: z.array(z.string().trim().min(1)).min(1),
    formality: z.number().int().min(1).max(5),
  }),
  score: z.number().int().min(1).max(10),
  whatWorks: z.string().trim().min(1),
  improvements: z.array(OutfitImprovementSchema).min(1).max(2),
  improvedOutfitIds: z.array(z.string().uuid()).max(6),
  missingPiece: MissingPieceSchema.nullable().optional(),
});

export type OutfitCriticOutput = z.infer<typeof OutfitCriticOutputSchema>;

export interface CompareOutfitInput {
  userHash: string;
  imageBuffer?: Buffer;
  imageUrl?: string;
  mimeType?: string;
  occasionText?: string;
  defaultCity?: string;
}

export interface CompareOutfitResult {
  detectedOutfit: OutfitCriticOutput["detectedOutfit"];
  score: number;
  whatWorks: string;
  improvements: OutfitImprovement[];
  improvedItems: SelectedOutfitItemSnapshot[];
  improvedOutfitIds: string[];
  missingPiece: MissingPiece | null;
  weatherContext: WeatherContext;
}

export interface OutfitCritic {
  compareAndImprove(
    input: CompareOutfitInput,
  ): Promise<NebiusResult<CompareOutfitResult>>;
}
