import type { NebiusTelemetry, PhotoMode } from "../types/wardrobe.js";
import {
  StylistEnrichmentService,
  type StylistEnrichmentDeps,
} from "./stylist-enrichment.js";

export interface HandleStylistMessageInput {
  userHash: string;
  text: string;
  imageUrls?: string[];
  imageBase64?: string;
  mimeType?: string;
  photoMode?: PhotoMode;
  defaultCity?: string;
}

export interface StylistTurnTelemetry {
  mode:
    | "ingest_photos"
    | "outfit_compared"
    | "instant_swap"
    | "wear_lock"
    | "outfit_skipped"
    | "trip_capsule"
    | "outfit_recommend";
  renderMs?: number;
  llm?: NebiusTelemetry;
  embed?: NebiusTelemetry;
  vision?: NebiusTelemetry[];
}

export interface HandleStylistMessageResult {
  text: string;
  mediaUrl?: string;
  outfitLogId?: string;
  capsuleId?: string;
  telemetry: StylistTurnTelemetry;
}

export type StylistTurnDeps = StylistEnrichmentDeps;

/**
 * Convenience wrapper delegating to StylistEnrichmentService for standalone turns.
 */
export async function handleStylistMessage(
  input: HandleStylistMessageInput,
  deps: StylistTurnDeps,
): Promise<HandleStylistMessageResult> {
  const service = new StylistEnrichmentService(deps);
  const enriched = await service.enrichTurn(input);

  if (enriched.mode === "closet_ingested") {
    return {
      text: enriched.suggestedText,
      telemetry: {
        mode: "ingest_photos",
        vision: enriched.telemetry.vision,
      },
    };
  }

  if (enriched.mode === "outfit_compared") {
    return {
      text: enriched.suggestedText,
      mediaUrl: enriched.cardImageUrl,
      telemetry: {
        mode: "outfit_compared",
        vision: enriched.telemetry.vision,
        renderMs: enriched.telemetry.renderMs,
      },
    };
  }

  if (enriched.mode === "instant_swap") {
    return {
      text: enriched.suggestedText,
      mediaUrl: enriched.cardImageUrl,
      outfitLogId: enriched.outfitLogId,
      telemetry: {
        mode: "instant_swap",
        renderMs: enriched.telemetry.renderMs,
      },
    };
  }

  if (enriched.mode === "wear_locked") {
    return {
      text: enriched.suggestedText,
      outfitLogId: enriched.outfitLogId,
      telemetry: {
        mode: "wear_lock",
      },
    };
  }

  if (enriched.mode === "outfit_skipped") {
    return {
      text: enriched.suggestedText,
      outfitLogId: enriched.outfitLogId,
      telemetry: {
        mode: "outfit_skipped",
      },
    };
  }

  if (enriched.mode === "trip_capsule") {
    return {
      text: enriched.suggestedText,
      mediaUrl: enriched.cardImageUrl,
      capsuleId: enriched.capsuleId,
      telemetry: {
        mode: "trip_capsule",
        llm: enriched.telemetry.llm,
        embed: enriched.telemetry.embed,
        renderMs: enriched.telemetry.renderMs,
      },
    };
  }

  return {
    text: enriched.suggestedText,
    mediaUrl: enriched.cardImageUrl,
    outfitLogId: enriched.outfitLogId,
    telemetry: {
      mode: "outfit_recommend",
      llm: enriched.telemetry.llm,
      embed: enriched.telemetry.embed,
      renderMs: enriched.telemetry.renderMs,
    },
  };
}

export function createStylistTurnHandler(deps: StylistTurnDeps) {
  return (input: HandleStylistMessageInput) => handleStylistMessage(input, deps);
}
