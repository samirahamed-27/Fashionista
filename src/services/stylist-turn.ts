import { toSelectedSnapshot } from "../ai/outfit-planner.js";
import { ingestClosetPhoto } from "../pipeline/ingest-closet-photo.js";
import {
  UserHashSchema,
  type ClosetRepository,
  type CutoutProcessor,
  type EmbeddingProvider,
  type NebiusTelemetry,
  type OutfitPlanner,
  type SelectedOutfitItemSnapshot,
  type SwapOption,
  type VisionTagger,
} from "../types/wardrobe.js";
import type { OutfitCardComposer } from "./outfit-card.js";

export interface HandleStylistMessageInput {
  userHash: string;
  text: string;
  imageUrls?: string[];
  defaultCity?: string;
}

export interface StylistTurnTelemetry {
  mode: "ingest_photos" | "instant_swap" | "wear_lock" | "outfit_recommend";
  renderMs?: number;
  llm?: NebiusTelemetry;
  embed?: NebiusTelemetry;
  vision?: NebiusTelemetry[];
}

export interface HandleStylistMessageResult {
  text: string;
  mediaUrl?: string;
  outfitLogId?: string;
  telemetry: StylistTurnTelemetry;
}

export interface StylistTurnDeps {
  visionTagger: VisionTagger;
  cutoutProcessor: CutoutProcessor;
  embeddingProvider: EmbeddingProvider;
  closetRepository: ClosetRepository;
  outfitPlanner: OutfitPlanner;
  outfitCardComposer: OutfitCardComposer;
  fetchImpl?: typeof fetch;
}

function formatIngestSummary(
  items: Array<{ category: string; metadata: { sub_type: string; colors: string[] } }>,
): string {
  const labels = items.map((item) => {
    const color = item.metadata.colors[0] ? `${item.metadata.colors[0]} ` : "";
    return `${color}${item.metadata.sub_type} (${item.category})`;
  });
  return `Saved ${items.length} item${items.length === 1 ? "" : "s"} to your private closet: ${labels.join(", ")}. Text an occasion anytime for an outfit!`;
}

function formatOutfitReplyText(params: {
  stylistLines: [string, string];
  swapOptions: SwapOption[];
  missingPiece?: string | null;
}): string {
  const [line1, line2] = params.stylistLines;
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

  if (params.missingPiece) {
    lines.push(`Tip: ${params.missingPiece}`);
  }

  return lines.join("\n");
}

export async function handleStylistMessage(
  input: HandleStylistMessageInput,
  deps: StylistTurnDeps,
): Promise<HandleStylistMessageResult> {
  const userHash = UserHashSchema.parse(input.userHash);
  const trimmed = String(input.text || "").trim();
  const imageUrls = (input.imageUrls ?? []).filter((u) => Boolean(u && u.trim()));

  // 1. Photo ingestion turn
  if (imageUrls.length > 0) {
    const allItems = [];
    const visionTelemetries: NebiusTelemetry[] = [];

    for (const imageUrl of imageUrls) {
      const result = await ingestClosetPhoto(
        {
          userHash,
          imageUrl,
          fetchImpl: deps.fetchImpl,
        },
        {
          visionTagger: deps.visionTagger,
          cutoutProcessor: deps.cutoutProcessor,
          embeddingProvider: deps.embeddingProvider,
          closetRepository: deps.closetRepository,
        },
      );
      allItems.push(...result.items);
      visionTelemetries.push(result.telemetry.vision);
    }

    return {
      text: formatIngestSummary(allItems),
      telemetry: {
        mode: "ingest_photos",
        vision: visionTelemetries,
      },
    };
  }

  // 2. Instant quick-swap ("1" or "2") — zero LLM calls
  if (/^[12]$/.test(trimmed)) {
    const swapKey = trimmed as "1" | "2";
    const latest = await deps.closetRepository.getLatestOutfitLog(userHash);
    if (!latest || latest.selectedItems.length === 0) {
      return {
        text: "I don't have a recent outfit to swap yet. Tell me where you're headed first!",
        telemetry: { mode: "instant_swap" },
      };
    }

    const chosenSwap = latest.swapOptions.find((opt) => opt.key === swapKey);
    if (!chosenSwap) {
      return {
        text: `Option ${swapKey} isn't available for this outfit. Reply WEAR to lock it in or text a new occasion.`,
        telemetry: { mode: "instant_swap" },
      };
    }

    const [replacementRecord] = await deps.closetRepository.getItemsByIds(userHash, [
      chosenSwap.itemId,
    ]);
    if (!replacementRecord) {
      return {
        text: "That swap piece is no longer in your closet. Text an occasion for a fresh look!",
        telemetry: { mode: "instant_swap" },
      };
    }

    const replacementSnapshot: SelectedOutfitItemSnapshot = toSelectedSnapshot({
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

    // Rotate the previous piece back into that swap slot so the user can toggle back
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

    const card = await deps.outfitCardComposer.composeOutfitCard({
      userHash,
      outfitLogId: latest.id,
      occasionText: latest.occasionText,
      weatherContext: latest.weatherContext,
      selectedItems: updatedSelected,
      swapOptions: updatedSwapOptions,
      variantSuffix: `swap${swapKey}-${Date.now()}`,
    });

    const updatedItemIds = updatedSelected.map((i) => i.id);
    await deps.closetRepository.updateOutfitLogSwap({
      outfitLogId: latest.id,
      userHash,
      itemIds: updatedItemIds,
      selectedItems: updatedSelected,
      swapOptions: updatedSwapOptions,
      cardImageUrl: card.cardImageUrl,
    });

    return {
      text: `Swapped to ${chosenSwap.label}. Reply WEAR to lock it in.`,
      mediaUrl: card.cardImageUrl,
      outfitLogId: latest.id,
      telemetry: {
        mode: "instant_swap",
        renderMs: card.renderMs,
      },
    };
  }

  // 3. Wear lock-in ("wear" / "wearing" / "lock")
  if (/^(wear|wearing|lock)$/i.test(trimmed)) {
    const latest = await deps.closetRepository.getLatestOutfitLog(userHash);
    if (!latest || latest.itemIds.length === 0) {
      return {
        text: "No active outfit to lock in yet. Tell me your occasion first!",
        telemetry: { mode: "wear_lock" },
      };
    }

    await deps.closetRepository.markOutfitWorn({
      outfitLogId: latest.id,
      userHash,
      itemIds: latest.itemIds,
    });

    return {
      text: "Locked in. I'll rotate these out for the next couple days.",
      outfitLogId: latest.id,
      telemetry: { mode: "wear_lock" },
    };
  }

  // 4. Occasion recommendation + flat-lay MMS card
  const rec = await deps.outfitPlanner.recommendOutfit({
    userHash,
    occasionText: trimmed || "everyday smart casual",
    defaultCity: input.defaultCity,
  });

  if (rec.data.selectedItems.length === 0) {
    return {
      text: `${rec.data.selection.stylistLines[0]}\n${rec.data.selection.stylistLines[1]}`,
      outfitLogId: rec.data.outfitLogId,
      telemetry: {
        mode: "outfit_recommend",
        llm: rec.telemetry,
        embed: rec.data.embedTelemetry,
      },
    };
  }

  const card = await deps.outfitCardComposer.composeOutfitCard({
    userHash,
    outfitLogId: rec.data.outfitLogId,
    occasionText: rec.data.occasionText,
    weatherContext: rec.data.weatherContext,
    selectedItems: rec.data.selectedItems.map(toSelectedSnapshot),
    swapOptions: rec.data.selection.swapOptions,
  });

  await deps.closetRepository.updateOutfitCardUrl(
    rec.data.outfitLogId,
    userHash,
    card.cardImageUrl,
  );

  return {
    mediaUrl: card.cardImageUrl,
    outfitLogId: rec.data.outfitLogId,
    text: formatOutfitReplyText({
      stylistLines: rec.data.selection.stylistLines,
      swapOptions: rec.data.selection.swapOptions,
      missingPiece: rec.data.selection.missingPiece,
    }),
    telemetry: {
      mode: "outfit_recommend",
      llm: rec.telemetry,
      embed: rec.data.embedTelemetry,
      renderMs: card.renderMs,
    },
  };
}

export function createStylistTurnHandler(deps: StylistTurnDeps) {
  return (input: HandleStylistMessageInput) => handleStylistMessage(input, deps);
}
