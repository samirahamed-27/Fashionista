import crypto from "node:crypto";
import { toSelectedSnapshot } from "../ai/outfit-planner.js";
import { ingestClosetPhoto } from "../pipeline/ingest-closet-photo.js";
import {
  UserHashSchema,
  type ClosetItemRecord,
  type ClosetRepository,
  type CutoutProcessor,
  type EmbeddingProvider,
  type MissingPiece,
  type NebiusTelemetry,
  type OutfitCritic,
  type OutfitCriticOutput,
  type OutfitImprovement,
  type OutfitPlanner,
  type PhotoMode,
  type ProClosetAudit,
  type SelectedOutfitItemSnapshot,
  type SwapOption,
  type TripDayOutfit,
  type TripWeatherForecast,
  type VisionTagger,
  type WeatherContext,
} from "../types/wardrobe.js";
import {
  BreezeContextClient,
  type BreezeContextProvider,
  type BreezeExternalContext,
} from "./breeze-client.js";
import type { OutfitCardComposer } from "./outfit-card.js";
import { buildProClosetAudit } from "./stripe.js";
import { detectTripIntent } from "./weather.js";

export interface EnrichStylistInput {
  userHash: string;
  text: string;
  imageUrls?: string[];
  imageBase64?: string;
  mimeType?: string;
  photoMode?: PhotoMode;
  defaultCity?: string;
  externalContext?: BreezeExternalContext | null;
}

export interface EnrichmentTelemetry {
  renderMs?: number;
  llm?: NebiusTelemetry;
  embed?: NebiusTelemetry;
  vision?: NebiusTelemetry[];
}

export type StylistEnrichmentResult =
  | {
      mode: "closet_ingested";
      taggedItems: ClosetItemRecord[];
      suggestedText: string;
      telemetry: EnrichmentTelemetry;
    }
  | {
      mode: "outfit_compared";
      score: number;
      whatWorks: string;
      detectedOutfit: OutfitCriticOutput["detectedOutfit"];
      improvements: OutfitImprovement[];
      improvedItems: SelectedOutfitItemSnapshot[];
      missingPiece: MissingPiece | null;
      weatherContext: WeatherContext;
      cardImageUrl?: string;
      suggestedText: string;
      telemetry: EnrichmentTelemetry;
    }
  | {
      mode: "instant_swap";
      outfitLogId?: string;
      cardImageUrl?: string;
      swappedLabel?: string;
      selectedItems: SelectedOutfitItemSnapshot[];
      swapOptions: SwapOption[];
      suggestedText: string;
      telemetry: EnrichmentTelemetry;
    }
  | {
      mode: "wear_locked";
      outfitLogId?: string;
      suggestedText: string;
      telemetry: EnrichmentTelemetry;
    }
  | {
      mode: "outfit_skipped";
      outfitLogId?: string;
      skippedItemIds: string[];
      suggestedText: string;
      telemetry: EnrichmentTelemetry;
    }
  | {
      mode: "trip_capsule";
      capsuleId: string;
      city: string;
      days: number;
      cardImageUrl?: string;
      forecast: TripWeatherForecast;
      capsuleItems: SelectedOutfitItemSnapshot[];
      dailyOutfits: TripDayOutfit[];
      missingPiece: MissingPiece | null;
      packingTip: string;
      proAudit?: ProClosetAudit;
      breezeContextUsed: boolean;
      suggestedText: string;
      telemetry: EnrichmentTelemetry;
    }
  | {
      mode: "outfit_recommendation";
      outfitLogId: string;
      cardImageUrl?: string;
      weatherContext: WeatherContext;
      selectedItems: SelectedOutfitItemSnapshot[];
      swapOptions: SwapOption[];
      suggestedLines: [string, string];
      suggestedStylistLines: [string, string];
      missingPiece: MissingPiece | null;
      cooldownFallbackNote: string | null;
      proAudit?: ProClosetAudit;
      breezeContextUsed: boolean;
      suggestedText: string;
      telemetry: EnrichmentTelemetry;
    };

export interface StylistEnrichmentDeps {
  visionTagger: VisionTagger;
  cutoutProcessor: CutoutProcessor;
  embeddingProvider: EmbeddingProvider;
  closetRepository: ClosetRepository;
  outfitPlanner: OutfitPlanner;
  outfitCardComposer: OutfitCardComposer;
  outfitCritic?: OutfitCritic;
  breezeClient?: BreezeContextProvider;
  fetchImpl?: typeof fetch;
}

function shouldComparePhoto(photoMode: PhotoMode | undefined, text: string): boolean {
  if (photoMode === "compare") return true;
  if (photoMode === "ingest") return false;
  return /\b(compare|rate|improve|outfit check|how does this look|how do i look|critique|upgrade|feedback|review)\b/i.test(
    text,
  );
}

function parseDataUri(input: string): { base64: string; mimeType?: string } {
  const commaIdx = input.indexOf(",");
  if (input.startsWith("data:") && commaIdx !== -1) {
    const header = input.slice(5, commaIdx);
    const mimeMatch = header.match(/^([^;]+)/);
    return {
      base64: input.slice(commaIdx + 1),
      mimeType: mimeMatch?.[1],
    };
  }
  return { base64: input };
}

function formatComparisonText(params: {
  score: number;
  whatWorks: string;
  improvements: OutfitImprovement[];
  missingPiece: MissingPiece | null;
}): string {
  const lines = [
    `Outfit Score: ${params.score}/10 — ${params.whatWorks}`,
    ...params.improvements.map(
      (imp) => `• ${imp.slot}: swap ${imp.currentPiece} → ${imp.suggestionText}`,
    ),
  ];
  const gapLine = formatMissingPieceLine(params.missingPiece);
  if (gapLine) lines.push(gapLine);
  return lines.join("\n");
}

function formatIngestSummary(items: ClosetItemRecord[]): string {
  const labels = items.map((item) => {
    const color = item.metadata.colors[0] ? `${item.metadata.colors[0]} ` : "";
    return `${color}${item.metadata.sub_type} (${item.category})`;
  });
  return `Saved ${items.length} item${items.length === 1 ? "" : "s"} to your private closet: ${labels.join(", ")}. Text an occasion anytime for an outfit!`;
}

function formatMissingPieceLine(missingPiece: MissingPiece | null | undefined): string | null {
  if (!missingPiece) return null;
  return `Gap tip: ${missingPiece.itemName} — ${missingPiece.styleMatchTip}`;
}

function formatSuggestedOutfitText(params: {
  suggestedLines: [string, string];
  swapOptions: SwapOption[];
  missingPiece?: MissingPiece | null;
}): string {
  const [line1, line2] = params.suggestedLines;
  const swap1 = params.swapOptions.find((s) => s.key === "1");
  const swap2 = params.swapOptions.find((s) => s.key === "2");

  const swapParts: string[] = [];
  if (swap1) swapParts.push(`Reply 1 for ${swap1.label}`);
  if (swap2) swapParts.push(`2 for ${swap2.label}`);

  const lines = [line1, line2];
  if (swapParts.length > 0) {
    lines.push(swapParts.join(" · "));
  } else {
    lines.push("Reply WEAR to lock it in.");
  }

  const gapLine = formatMissingPieceLine(params.missingPiece);
  if (gapLine) lines.push(gapLine);

  return lines.join("\n");
}

function formatTripCapsuleText(params: {
  city: string;
  days: number;
  forecast: TripWeatherForecast;
  capsuleItems: SelectedOutfitItemSnapshot[];
  dailyOutfits: TripDayOutfit[];
  packingTip: string;
  missingPiece: MissingPiece | null;
}): string {
  const byId = new Map(params.capsuleItems.map((i) => [i.id, i]));
  const dayLines = params.dailyOutfits.map((d) => {
    const names = d.itemIds
      .map((id) => byId.get(id)?.sub_type)
      .filter((n): n is string => Boolean(n))
      .join(" + ");
    return `Day ${d.day} (${d.label}): ${names}`;
  });

  const lines = [
    `${params.days}-Day ${params.city} Capsule (${params.forecast.minTempC}°C–${params.forecast.maxTempC}°C, rain risk ${params.forecast.maxPrecipProb}%)`,
    `Pack ${params.capsuleItems.length} pieces: ${params.capsuleItems.map((i) => i.sub_type).join(", ")}.`,
    ...dayLines,
    params.packingTip,
  ];

  const gapLine = formatMissingPieceLine(params.missingPiece);
  if (gapLine) lines.push(gapLine);

  return lines.join("\n");
}

/**
 * Non-destructive stylist enrichment module.
 * Reads optional breeze context without mutating breeze's data, handles wear-history,
 * Trip Packing mode, Missing Piece detection, and flat-lay card generation.
 */
export class StylistEnrichmentService {
  private readonly deps: StylistEnrichmentDeps;
  private readonly breezeClient: BreezeContextProvider;

  constructor(deps: StylistEnrichmentDeps) {
    this.deps = deps;
    this.breezeClient = deps.breezeClient ?? new BreezeContextClient();
  }

  async enrichTurn(input: EnrichStylistInput): Promise<StylistEnrichmentResult> {
    const userHash = UserHashSchema.parse(input.userHash);
    const trimmed = String(input.text || "").trim();
    const imageUrls = (input.imageUrls ?? []).filter((u) => Boolean(u && u.trim()));
    const parsedData = input.imageBase64?.trim()
      ? parseDataUri(input.imageBase64.trim())
      : null;
    const imageBuffer = parsedData?.base64
      ? Buffer.from(parsedData.base64, "base64")
      : undefined;
    const resolvedMimeType = input.mimeType || parsedData?.mimeType || "image/jpeg";
    const hasPhoto = Boolean(imageBuffer || imageUrls.length > 0);

    // 1. Photo handling: either Compare & Improve (OutfitCritic) or Ingest to Closet
    if (hasPhoto) {
      if (shouldComparePhoto(input.photoMode, trimmed)) {
        if (!this.deps.outfitCritic) {
          if (input.photoMode === "compare") {
            throw new Error("OutfitCritic is not configured for compare mode");
          }
        } else {
          const critic = await this.deps.outfitCritic.compareAndImprove({
            userHash,
            imageBuffer,
            imageUrl: imageUrls[0],
            mimeType: resolvedMimeType,
            occasionText: trimmed,
            defaultCity: input.defaultCity,
          });

          let cardImageUrl: string | undefined;
          let renderMs: number | undefined;
          if (critic.data.improvedItems.length > 0) {
            const card = await this.deps.outfitCardComposer.composeOutfitCard({
              userHash,
              outfitLogId: `compare-${crypto.randomUUID()}`,
              occasionText: trimmed ? `Upgrade · ${trimmed}` : "Upgraded Outfit Edit",
              weatherContext: critic.data.weatherContext,
              selectedItems: critic.data.improvedItems,
              swapOptions: [],
            });
            cardImageUrl = card.cardImageUrl;
            renderMs = card.renderMs;
          }

          return {
            mode: "outfit_compared",
            score: critic.data.score,
            whatWorks: critic.data.whatWorks,
            detectedOutfit: critic.data.detectedOutfit,
            improvements: critic.data.improvements,
            improvedItems: critic.data.improvedItems,
            missingPiece: critic.data.missingPiece,
            weatherContext: critic.data.weatherContext,
            cardImageUrl,
            suggestedText: formatComparisonText({
              score: critic.data.score,
              whatWorks: critic.data.whatWorks,
              improvements: critic.data.improvements,
              missingPiece: critic.data.missingPiece,
            }),
            telemetry: {
              vision: [critic.telemetry],
              renderMs,
            },
          };
        }
      }

      const ingestInputs = [
        ...(imageBuffer
          ? [{ imageBuffer, mimeType: resolvedMimeType }]
          : []),
        ...imageUrls.map((imageUrl) => ({
          imageUrl,
          fetchImpl: this.deps.fetchImpl,
        })),
      ];

      const results = await Promise.all(
        ingestInputs.map((item) =>
          ingestClosetPhoto(
            {
              userHash,
              ...item,
            },
            {
              visionTagger: this.deps.visionTagger,
              cutoutProcessor: this.deps.cutoutProcessor,
              embeddingProvider: this.deps.embeddingProvider,
              closetRepository: this.deps.closetRepository,
            },
          ),
        ),
      );

      const taggedItems = results.flatMap((r) => r.items);
      const visionTelemetries = results.map((r) => r.telemetry.vision);

      return {
        mode: "closet_ingested",
        taggedItems,
        suggestedText: formatIngestSummary(taggedItems),
        telemetry: {
          vision: visionTelemetries,
        },
      };
    }

    // 2. Instant quick-swap ("1" or "2") — zero LLM call
    if (/^[12]$/.test(trimmed)) {
      const swapKey = trimmed as "1" | "2";
      const latest = await this.deps.closetRepository.getLatestOutfitLog(userHash);
      if (!latest || latest.selectedItems.length === 0) {
        return {
          mode: "instant_swap",
          selectedItems: [],
          swapOptions: [],
          suggestedText:
            "I don't have a recent outfit to swap yet. Tell me where you're headed first!",
          telemetry: {},
        };
      }

      const chosenSwap = latest.swapOptions.find((opt) => opt.key === swapKey);
      if (!chosenSwap) {
        return {
          mode: "instant_swap",
          outfitLogId: latest.id,
          selectedItems: latest.selectedItems,
          swapOptions: latest.swapOptions,
          suggestedText: `Option ${swapKey} isn't available for this outfit. Reply WEAR to lock it in or text a new occasion.`,
          telemetry: {},
        };
      }

      const [replacementRecord] = await this.deps.closetRepository.getItemsByIds(userHash, [
        chosenSwap.itemId,
      ]);
      if (!replacementRecord) {
        return {
          mode: "instant_swap",
          outfitLogId: latest.id,
          selectedItems: latest.selectedItems,
          swapOptions: latest.swapOptions,
          suggestedText:
            "That swap piece is no longer in your closet. Text an occasion for a fresh look!",
          telemetry: {},
        };
      }

      const replacementSnapshot = toSelectedSnapshot({
        ...replacementRecord,
        distance: 0,
      });

      const previousInSlot = latest.selectedItems.find(
        (item) => item.category === chosenSwap.slot,
      );

      const updatedSelected: SelectedOutfitItemSnapshot[] = previousInSlot
        ? latest.selectedItems.map((item) =>
            item.id === previousInSlot.id ? replacementSnapshot : item,
          )
        : [...latest.selectedItems, replacementSnapshot];

      const updatedSwapOptions: SwapOption[] = latest.swapOptions.map((opt) => {
        if (opt.key !== swapKey || !previousInSlot) return opt;
        const color = previousInSlot.colors[0] ? `${previousInSlot.colors[0]} ` : "";
        return {
          key: swapKey,
          slot: chosenSwap.slot,
          itemId: previousInSlot.id,
          label: `${color}${previousInSlot.sub_type}`.trim(),
        };
      });

      const card = await this.deps.outfitCardComposer.composeOutfitCard({
        userHash,
        outfitLogId: latest.id,
        occasionText: latest.occasionText,
        weatherContext: latest.weatherContext,
        selectedItems: updatedSelected,
        swapOptions: updatedSwapOptions,
        variantSuffix: `swap${swapKey}-${Date.now()}`,
      });

      await this.deps.closetRepository.updateOutfitLogSwap({
        outfitLogId: latest.id,
        userHash,
        itemIds: updatedSelected.map((i) => i.id),
        selectedItems: updatedSelected,
        swapOptions: updatedSwapOptions,
        cardImageUrl: card.cardImageUrl,
      });

      return {
        mode: "instant_swap",
        outfitLogId: latest.id,
        cardImageUrl: card.cardImageUrl,
        swappedLabel: chosenSwap.label,
        selectedItems: updatedSelected,
        swapOptions: updatedSwapOptions,
        suggestedText: `Swapped to ${chosenSwap.label}. Reply WEAR to lock it in.`,
        telemetry: {
          renderMs: card.renderMs,
        },
      };
    }

    // 3. Wear lock-in ("wear" / "wearing" / "lock" / "wearing this")
    if (/^(wear|wearing|lock|wearing this)$/i.test(trimmed)) {
      const latest = await this.deps.closetRepository.getLatestOutfitLog(userHash);
      if (!latest || latest.itemIds.length === 0) {
        return {
          mode: "wear_locked",
          suggestedText: "No active outfit to lock in yet. Tell me your occasion first!",
          telemetry: {},
        };
      }

      await this.deps.closetRepository.markOutfitWorn({
        outfitLogId: latest.id,
        userHash,
        itemIds: latest.itemIds,
      });

      return {
        mode: "wear_locked",
        outfitLogId: latest.id,
        suggestedText: "Locked in. I'll rotate these out for the next couple days.",
        telemetry: {},
      };
    }

    // 3b. Negative feedback ("skip" / "dislike" / "pass" / "nope")
    if (/^(skip|dislike|pass|nope)$/i.test(trimmed)) {
      const latest = await this.deps.closetRepository.getLatestOutfitLog(userHash);
      if (!latest || latest.itemIds.length === 0) {
        return {
          mode: "outfit_skipped",
          skippedItemIds: [],
          suggestedText: "No recent outfit to skip. Tell me what occasion you're dressing for!",
          telemetry: {},
        };
      }

      if (this.deps.closetRepository.markOutfitSkipped) {
        await this.deps.closetRepository.markOutfitSkipped({
          outfitLogId: latest.id,
          userHash,
        });
      }

      return {
        mode: "outfit_skipped",
        outfitLogId: latest.id,
        skippedItemIds: latest.itemIds,
        suggestedText:
          "Got it—skipped that combo and noted your feedback. Text a new vibe or reply 1/2 to swap pieces!",
        telemetry: {},
      };
    }

    // Fetch optional read-only breeze context concurrently with Pro Pass check
    const [fetchedExternalContext, hasPro] = await Promise.all([
      input.externalContext !== undefined
        ? Promise.resolve(input.externalContext)
        : this.breezeClient.fetchContext({
            userHash,
            text: trimmed,
          }),
      this.deps.closetRepository.hasProPass(userHash),
    ]);

    const contextCity =
      typeof fetchedExternalContext?.preferredCity === "string"
        ? fetchedExternalContext.preferredCity
        : undefined;

    // 4. Trip Packing mode (multi-day forecast + 5-6 piece mix-and-match capsule)
    const tripIntent = detectTripIntent(trimmed, input.defaultCity ?? contextCity);
    if (tripIntent.isTrip && this.deps.outfitPlanner.planTripCapsule) {
      const city = tripIntent.city || input.defaultCity || contextCity || "London";
      const trip = await this.deps.outfitPlanner.planTripCapsule({
        userHash,
        text: trimmed,
        days: tripIntent.days,
        city,
        externalContext: fetchedExternalContext ?? null,
      });

      const snapshots = trip.data.capsuleItems.map(toSelectedSnapshot);
      let cardImageUrl: string | undefined;
      let renderMs: number | undefined;

      const [cardResult, proAudit] = await Promise.all([
        snapshots.length > 0 && this.deps.outfitCardComposer.composeTripCapsuleCard
          ? this.deps.outfitCardComposer.composeTripCapsuleCard({
              userHash,
              capsuleId: trip.data.capsuleId,
              city: trip.data.city,
              days: trip.data.days,
              occasionText: trip.data.occasionText,
              forecast: trip.data.forecast,
              capsuleItems: snapshots,
              dailyOutfits: trip.data.dailyOutfits,
            })
          : Promise.resolve(undefined),
        hasPro
          ? this.deps.closetRepository
              .getAllUserItems(userHash)
              .then(buildProClosetAudit)
          : Promise.resolve(undefined),
      ]);

      if (cardResult) {
        cardImageUrl = cardResult.cardImageUrl;
        renderMs = cardResult.renderMs;
        await this.deps.closetRepository.updateTripCapsuleCardUrl(
          trip.data.capsuleId,
          userHash,
          cardResult.cardImageUrl,
        );
      }

      return {
        mode: "trip_capsule",
        capsuleId: trip.data.capsuleId,
        city: trip.data.city,
        days: trip.data.days,
        cardImageUrl,
        forecast: trip.data.forecast,
        capsuleItems: snapshots,
        dailyOutfits: trip.data.dailyOutfits,
        missingPiece: trip.data.missingPiece,
        packingTip: trip.data.packingTip,
        proAudit,
        breezeContextUsed: Boolean(fetchedExternalContext),
        suggestedText:
          snapshots.length === 0
            ? `${trip.data.packingTip}${trip.data.missingPiece ? `\n${formatMissingPieceLine(trip.data.missingPiece)}` : ""}`
            : formatTripCapsuleText({
                city: trip.data.city,
                days: trip.data.days,
                forecast: trip.data.forecast,
                capsuleItems: snapshots,
                dailyOutfits: trip.data.dailyOutfits,
                packingTip: trip.data.packingTip,
                missingPiece: trip.data.missingPiece,
              }),
        telemetry: {
          llm: trip.telemetry,
          embed: trip.data.embedTelemetry,
          renderMs,
        },
      };
    }

    // 5. Daily occasion recommendation + flat-lay card
    const rec = await this.deps.outfitPlanner.recommendOutfit({
      userHash,
      occasionText: trimmed || "everyday smart casual",
      defaultCity: input.defaultCity,
      externalContext: fetchedExternalContext ?? null,
    });

    const snapshots = rec.data.selectedItems.map(toSelectedSnapshot);

    if (snapshots.length === 0) {
      const proAudit = hasPro
        ? buildProClosetAudit(await this.deps.closetRepository.getAllUserItems(userHash))
        : undefined;
      return {
        mode: "outfit_recommendation",
        outfitLogId: rec.data.outfitLogId,
        weatherContext: rec.data.weatherContext,
        selectedItems: [],
        swapOptions: [],
        suggestedLines: rec.data.selection.suggestedLines,
        suggestedStylistLines: rec.data.selection.suggestedLines,
        missingPiece: rec.data.selection.missingPiece ?? null,
        cooldownFallbackNote: rec.data.cooldownFallbackNote,
        proAudit,
        breezeContextUsed: Boolean(fetchedExternalContext),
        suggestedText: `${rec.data.selection.suggestedLines[0]}\n${rec.data.selection.suggestedLines[1]}`,
        telemetry: {
          llm: rec.telemetry,
          embed: rec.data.embedTelemetry,
        },
      };
    }

    const [card, proAudit] = await Promise.all([
      this.deps.outfitCardComposer.composeOutfitCard({
        userHash,
        outfitLogId: rec.data.outfitLogId,
        occasionText: rec.data.occasionText,
        weatherContext: rec.data.weatherContext,
        selectedItems: snapshots,
        swapOptions: rec.data.selection.swapOptions,
      }),
      hasPro
        ? this.deps.closetRepository
            .getAllUserItems(userHash)
            .then(buildProClosetAudit)
        : Promise.resolve(undefined),
    ]);

    await this.deps.closetRepository.updateOutfitCardUrl(
      rec.data.outfitLogId,
      userHash,
      card.cardImageUrl,
    );

    return {
      mode: "outfit_recommendation",
      outfitLogId: rec.data.outfitLogId,
      cardImageUrl: card.cardImageUrl,
      weatherContext: rec.data.weatherContext,
      selectedItems: snapshots,
      swapOptions: rec.data.selection.swapOptions,
      suggestedLines: rec.data.selection.suggestedLines,
      suggestedStylistLines: rec.data.selection.suggestedLines,
      missingPiece: rec.data.selection.missingPiece ?? null,
      cooldownFallbackNote: rec.data.cooldownFallbackNote,
      proAudit,
      breezeContextUsed: Boolean(fetchedExternalContext),
      suggestedText: formatSuggestedOutfitText({
        suggestedLines: rec.data.selection.suggestedLines,
        swapOptions: rec.data.selection.swapOptions,
        missingPiece: rec.data.selection.missingPiece,
      }),
      telemetry: {
        llm: rec.telemetry,
        embed: rec.data.embedTelemetry,
        renderMs: card.renderMs,
      },
    };
  }
}
