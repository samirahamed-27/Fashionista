import type { StylistEnrichmentResult } from "./stylist-enrichment.js";

export type LinqMessagePart =
  | { type: "text"; value: string }
  | { type: "media"; url: string };

export interface BreezeReplyEnvelope {
  replyText: string;
  parts: LinqMessagePart[];
  cardImageUrl?: string;
  enrichment: StylistEnrichmentResult | null;
}

/**
 * Feature-safe adapter that lets Samir (breeze)'s reply layer attach our
 * flat-lay MMS card and optional enrichment without replacing or altering
 * breeze's outbound reply text or fallback behavior.
 */
export function buildEnrichedBreezeReply(params: {
  breezeReplyText: string;
  enrichment?: StylistEnrichmentResult | null;
}): BreezeReplyEnvelope {
  const baseText = String(params.breezeReplyText || "").trim();
  const enrichment = params.enrichment ?? null;
  const cardImageUrl =
    enrichment && "cardImageUrl" in enrichment ? enrichment.cardImageUrl : undefined;

  const finalText = baseText || enrichment?.suggestedText || "";
  const parts: LinqMessagePart[] = [];

  if (finalText) {
    parts.push({ type: "text", value: finalText });
  }
  if (cardImageUrl) {
    parts.push({ type: "media", url: cardImageUrl });
  }

  return {
    replyText: finalText,
    parts,
    cardImageUrl,
    enrichment,
  };
}

/**
 * Wraps an existing breeze reply generator cleanly behind an opt-in feature flag
 * (`FASHIONISTA_ENRICH_ENABLED=true`). If enrichment is disabled or throws,
 * breeze's original reply is returned untouched.
 */
export function createFeatureSafeBreezeAdapter(options: {
  enabled?: boolean;
  enrichFn: (input: {
    userHash: string;
    text: string;
    imageUrls?: string[];
  }) => Promise<StylistEnrichmentResult>;
}) {
  const isEnabled =
    options.enabled ?? process.env.FASHIONISTA_ENRICH_ENABLED === "true";

  return async function adaptBreezeReply(params: {
    userHash: string;
    inboundText: string;
    imageUrls?: string[];
    generateBreezeReply: () => Promise<{ reply: string }>;
  }): Promise<BreezeReplyEnvelope> {
    const breezeOutcome = await params.generateBreezeReply();

    if (!isEnabled) {
      return buildEnrichedBreezeReply({
        breezeReplyText: breezeOutcome.reply,
        enrichment: null,
      });
    }

    try {
      const enrichment = await options.enrichFn({
        userHash: params.userHash,
        text: params.inboundText,
        imageUrls: params.imageUrls,
      });
      return buildEnrichedBreezeReply({
        breezeReplyText: breezeOutcome.reply,
        enrichment,
      });
    } catch {
      return buildEnrichedBreezeReply({
        breezeReplyText: breezeOutcome.reply,
        enrichment: null,
      });
    }
  };
}
