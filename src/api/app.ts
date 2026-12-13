import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { hashUserId, redactPii } from "../config/env.js";
import { ingestClosetPhoto } from "../pipeline/ingest-closet-photo.js";
import type { BreezeContextProvider } from "../services/breeze-client.js";
import type { OutfitCardComposer } from "../services/outfit-card.js";
import { StripePassService, buildProClosetAudit } from "../services/stripe.js";
import { StylistEnrichmentService } from "../services/stylist-enrichment.js";
import { handleStylistMessage } from "../services/stylist-turn.js";
import {
  HERO_CATEGORIES,
  PHOTO_MODES,
  UserHashSchema,
  type ClosetRepository,
  type CutoutProcessor,
  type EmbeddingProvider,
  type OutfitCritic,
  type OutfitPlanner,
  type VisionTagger,
} from "../types/wardrobe.js";
import { renderWardrobeCompanionHtml } from "./companion-ui.js";

// Max ~5MB decoded image (roughly 7M base64 chars) to guard JSON payloads
export const MAX_IMAGE_BASE64_LENGTH = 7_000_000;
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function isValidImageBase64(value: string): boolean {
  const cleaned = value.startsWith("data:")
    ? value.slice(value.indexOf(",") + 1)
    : value;
  return (
    cleaned.length > 0 &&
    cleaned.length <= MAX_IMAGE_BASE64_LENGTH &&
    /^[A-Za-z0-9+/=\r\n]+$/.test(cleaned)
  );
}

const IngestBodySchema = z
  .object({
    senderId: z.string().min(1).optional(),
    userHash: UserHashSchema.optional(),
    imageBase64: z.string().min(1).optional(),
    imageUrl: z.string().url().optional(),
    mimeType: z.string().min(1).optional(),
  })
  .refine((d) => Boolean(d.senderId || d.userHash), {
    message: "Provide either senderId or userHash",
  })
  .refine((d) => Boolean(d.imageBase64 || d.imageUrl), {
    message: "Provide either imageBase64 or imageUrl",
  });

const RecommendBodySchema = z
  .object({
    senderId: z.string().min(1).optional(),
    userHash: UserHashSchema.optional(),
    occasionText: z.string().trim().min(1),
    defaultCity: z.string().trim().min(1).optional(),
    externalContext: z.record(z.string(), z.unknown()).optional(),
    weatherContext: z
      .object({
        city: z.string().optional(),
        tempC: z.number().optional(),
        feelsLikeC: z.number().optional(),
        precipProb: z.number().optional(),
        conditionLabel: z.string().optional(),
        condition: z.string().optional(),
        weatherTag: z.string().optional(),
        summary: z.string().optional(),
      })
      .optional(),
    formalityRange: z
      .tuple([z.number().int().min(1).max(5), z.number().int().min(1).max(5)])
      .optional(),
    excludeRecentlyWornDays: z.number().int().positive().optional(),
  })
  .refine((d) => Boolean(d.senderId || d.userHash), {
    message: "Provide either senderId or userHash",
  });

export const StylistTurnBodySchema = z
  .object({
    senderId: z.string().min(1).optional(),
    userHash: UserHashSchema.optional(),
    text: z.string().default(""),
    imageUrls: z.array(z.string().url()).optional(),
    imageBase64: z
      .string()
      .min(1)
      .max(MAX_IMAGE_BASE64_LENGTH, "imageBase64 exceeds 5MB limit")
      .refine(isValidImageBase64, "Invalid or oversized base64 image")
      .optional(),
    mimeType: z
      .string()
      .refine((m) => ALLOWED_MIME_TYPES.has(m), "Unsupported image mimeType")
      .optional(),
    photoMode: z.enum(PHOTO_MODES).default("auto"),
    defaultCity: z.string().trim().min(1).optional(),
    externalContext: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((d) => Boolean(d.senderId || d.userHash), {
    message: "Provide either senderId or userHash",
  });

export const BrainBodySchema = z.object({
  chatId: z.string().min(1).default("web_default"),
  userHash: UserHashSchema.optional(),
  text: z.string().default(""),
  imageUrls: z.array(z.string().url()).optional(),
  imageBase64: z
    .string()
    .min(1)
    .max(MAX_IMAGE_BASE64_LENGTH, "imageBase64 exceeds 5MB limit")
    .refine(isValidImageBase64, "Invalid or oversized base64 image")
    .optional(),
  mimeType: z
    .string()
    .refine((m) => ALLOWED_MIME_TYPES.has(m), "Unsupported image mimeType")
    .optional(),
  photoMode: z.enum(PHOTO_MODES).default("auto"),
  defaultCity: z.string().trim().min(1).optional(),
});

const StripeCheckoutBodySchema = z
  .object({
    senderId: z.string().min(1).optional(),
    userHash: UserHashSchema.optional(),
  })
  .refine((d) => Boolean(d.senderId || d.userHash), {
    message: "Provide either senderId or userHash",
  });

export interface WardrobeAppDeps {
  visionTagger: VisionTagger;
  cutoutProcessor: CutoutProcessor;
  embeddingProvider: EmbeddingProvider;
  closetRepository: ClosetRepository;
  outfitPlanner: OutfitPlanner;
  outfitCardComposer?: OutfitCardComposer;
  outfitCritic?: OutfitCritic;
  breezeClient?: BreezeContextProvider;
  stripeService?: StripePassService;
  localCutoutsDir?: string;
  phoneE164?: string;
  realRepliesEnabled?: boolean;
}

export function createWardrobeApp(deps: WardrobeAppDeps): Hono {
  const app = new Hono();
  const stripeService = deps.stripeService ?? new StripePassService();
  const turnsByUser = new Map<
    string,
    Array<{ role: "user" | "assistant"; text: string; timestamp: string }>
  >();

  app.onError((err, c) => {
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || /abort|timeout/i.test(err.message));
    const isValidation =
      err instanceof z.ZodError ||
      (err instanceof Error && /not configured|requires|invalid/i.test(err.message));
    const status = isValidation ? 400 : isAbort ? 504 : 500;
    return c.json(
      {
        ok: false,
        error: redactPii(err instanceof Error ? err.message : "internal_error"),
      },
      status,
    );
  });

  const recordTurn = (userHash: string, role: "user" | "assistant", text: string) => {
    const existing = turnsByUser.get(userHash) ?? [];
    existing.push({
      role,
      text: redactPii(text),
      timestamp: new Date().toISOString(),
    });
    turnsByUser.set(userHash, existing.slice(-5));
  };

  app.get("/", (c) => {
    const html = renderWardrobeCompanionHtml({
      phoneE164: deps.phoneE164 ?? process.env.LINQ_PHONE_E164,
      realRepliesEnabled:
        deps.realRepliesEnabled ?? process.env.LINQ_ENABLE_REAL_REPLIES === "true",
      stripeEnabled: stripeService.isCheckoutEnabled(),
    });
    return c.html(html);
  });

  app.get("/health", (c) => {
    return c.json({ ok: true, service: "fashionista-wardrobe-api" });
  });

  app.get("/api/turns", (c) => {
    const rawUserHash = c.req.query("userHash");
    const chatId = c.req.query("chatId");
    if (!rawUserHash && !chatId) {
      return c.json({ turns: [] });
    }
    const resolvedHash = rawUserHash
      ? UserHashSchema.safeParse(rawUserHash)
      : { success: true as const, data: hashUserId(chatId!) };
    if (!resolvedHash.success) {
      return c.json({ ok: false, error: "Invalid userHash" }, 400);
    }
    return c.json({ turns: [...(turnsByUser.get(resolvedHash.data) ?? [])] });
  });

  app.get("/api/closet", async (c) => {
    const rawUserHash = c.req.query("userHash");
    const chatId = c.req.query("chatId");
    if (!rawUserHash && !chatId) {
      return c.json({ ok: false, error: "Provide userHash or chatId" }, 400);
    }

    const resolvedHash = rawUserHash
      ? UserHashSchema.safeParse(rawUserHash)
      : { success: true as const, data: hashUserId(chatId!) };

    if (!resolvedHash.success) {
      return c.json({ ok: false, error: "Invalid userHash" }, 400);
    }

    const userHash = resolvedHash.data;
    const rawItems = await deps.closetRepository.getAllUserItems(userHash);
    const cooldownCutoff = Date.now() - 2 * 86_400_000;

    return c.json({
      ok: true,
      userHash,
      total: rawItems.length,
      items: rawItems.map((item) => ({
        id: item.id,
        category: item.category,
        sub_type: item.metadata.sub_type,
        colors: item.metadata.colors,
        fabric: item.metadata.fabric,
        formality: item.formality,
        weatherTags: item.weatherTags,
        cutoutImageUrl: item.cutoutImageUrl,
        wearCount: item.wearCount,
        lastWornAt: item.lastWornAt ? item.lastWornAt.toISOString() : null,
        inCooldown:
          (HERO_CATEGORIES as readonly string[]).includes(item.category) &&
          Boolean(item.lastWornAt && item.lastWornAt.getTime() >= cooldownCutoff),
      })),
    });
  });

  app.post("/v1/wardrobe/ingest", async (c) => {
    const json = await c.req.json().catch(() => null);
    const parsed = IngestBodySchema.safeParse(json);
    if (!parsed.success) {
      return c.json({ ok: false, error: parsed.error.flatten() }, 400);
    }

    const { senderId, userHash, imageBase64, imageUrl, mimeType } = parsed.data;
    const resolvedHash = userHash ?? hashUserId(senderId!);
    const imageBuffer = imageBase64 ? Buffer.from(imageBase64, "base64") : undefined;

    const result = await ingestClosetPhoto(
      {
        userHash: resolvedHash,
        imageBuffer,
        imageUrl,
        mimeType,
      },
      {
        visionTagger: deps.visionTagger,
        cutoutProcessor: deps.cutoutProcessor,
        embeddingProvider: deps.embeddingProvider,
        closetRepository: deps.closetRepository,
      },
    );

    return c.json({ ok: true, ...result }, 201);
  });

  app.post("/v1/outfits/recommend", async (c) => {
    const json = await c.req.json().catch(() => null);
    const parsed = RecommendBodySchema.safeParse(json);
    if (!parsed.success) {
      return c.json({ ok: false, error: parsed.error.flatten() }, 400);
    }

    const {
      senderId,
      userHash,
      occasionText,
      defaultCity,
      externalContext,
      weatherContext,
      formalityRange,
      excludeRecentlyWornDays,
    } = parsed.data;
    const resolvedHash = userHash ?? hashUserId(senderId!);

    const recommendation = await deps.outfitPlanner.recommendOutfit({
      userHash: resolvedHash,
      occasionText,
      defaultCity,
      externalContext,
      weatherContext,
      formalityRange,
      excludeRecentlyWornDays,
    });

    return c.json({ ok: true, ...recommendation });
  });

  if (deps.outfitCardComposer) {
    const cardComposer = deps.outfitCardComposer;
    const enrichmentService = new StylistEnrichmentService({
      visionTagger: deps.visionTagger,
      cutoutProcessor: deps.cutoutProcessor,
      embeddingProvider: deps.embeddingProvider,
      closetRepository: deps.closetRepository,
      outfitPlanner: deps.outfitPlanner,
      outfitCardComposer: cardComposer,
      outfitCritic: deps.outfitCritic,
      breezeClient: deps.breezeClient,
    });

    app.post("/api/brain", async (c) => {
      const json = await c.req.json().catch(() => null);
      const parsed = BrainBodySchema.safeParse(json);
      if (!parsed.success) {
        return c.json({ ok: false, error: parsed.error.flatten() }, 400);
      }

      const {
        chatId,
        userHash,
        text,
        imageUrls,
        imageBase64,
        mimeType,
        photoMode,
        defaultCity,
      } = parsed.data;
      const resolvedHash = userHash ?? hashUserId(chatId);

      if (/^refresh$/i.test(text.trim()) && !imageBase64 && !imageUrls?.length) {
        turnsByUser.delete(resolvedHash);
        return c.json({
          ok: true,
          userId: resolvedHash,
          cleared: true,
          reply: "Messages cleared! Tell me where you're headed or attach a photo.",
        });
      }

      const enrichment = await enrichmentService.enrichTurn({
        userHash: resolvedHash,
        text,
        imageUrls,
        imageBase64,
        mimeType,
        photoMode,
        defaultCity,
      });

      recordTurn(resolvedHash, "user", text || "[photo]");
      recordTurn(resolvedHash, "assistant", enrichment.suggestedText);

      return c.json({
        ok: true,
        userId: resolvedHash,
        reply: enrichment.suggestedText,
        ...enrichment,
      });
    });

    app.post("/api/stylist/enrich", async (c) => {
      const json = await c.req.json().catch(() => null);
      const parsed = StylistTurnBodySchema.safeParse(json);
      if (!parsed.success) {
        return c.json({ ok: false, error: parsed.error.flatten() }, 400);
      }

      const {
        senderId,
        userHash,
        text,
        imageUrls,
        imageBase64,
        mimeType,
        photoMode,
        defaultCity,
        externalContext,
      } = parsed.data;
      const resolvedHash = userHash ?? hashUserId(senderId!);

      const enrichment = await enrichmentService.enrichTurn({
        userHash: resolvedHash,
        text,
        imageUrls,
        imageBase64,
        mimeType,
        photoMode,
        defaultCity,
        externalContext: externalContext ?? undefined,
      });

      return c.json({ ok: true, ...enrichment });
    });

    app.post("/v1/stylist/turn", async (c) => {
      const json = await c.req.json().catch(() => null);
      const parsed = StylistTurnBodySchema.safeParse(json);
      if (!parsed.success) {
        return c.json({ ok: false, error: parsed.error.flatten() }, 400);
      }

      const {
        senderId,
        userHash,
        text,
        imageUrls,
        imageBase64,
        mimeType,
        photoMode,
        defaultCity,
      } = parsed.data;
      const resolvedHash = userHash ?? hashUserId(senderId!);

      const outcome = await handleStylistMessage(
        {
          userHash: resolvedHash,
          text,
          imageUrls,
          imageBase64,
          mimeType,
          photoMode,
          defaultCity,
        },
        {
          visionTagger: deps.visionTagger,
          cutoutProcessor: deps.cutoutProcessor,
          embeddingProvider: deps.embeddingProvider,
          closetRepository: deps.closetRepository,
          outfitPlanner: deps.outfitPlanner,
          outfitCardComposer: cardComposer,
          outfitCritic: deps.outfitCritic,
          breezeClient: deps.breezeClient,
        },
      );

      return c.json({ ok: true, ...outcome });
    });
  }

  // Optional, non-blocking $1 Stripe Pass routes
  app.post("/api/stripe/checkout", async (c) => {
    const json = await c.req.json().catch(() => null);
    const parsed = StripeCheckoutBodySchema.safeParse(json);
    if (!parsed.success) {
      return c.json({ ok: false, error: parsed.error.flatten() }, 400);
    }

    const resolvedHash = parsed.data.userHash ?? hashUserId(parsed.data.senderId!);
    const reqOrigin = new URL(c.req.url).origin;
    const session = await stripeService.createOneDollarCheckoutSession({
      userHash: resolvedHash,
      appUrlOverride: process.env.NEXT_PUBLIC_APP_URL ? undefined : reqOrigin,
    });
    return c.json({ ok: true, ...session });
  });

  app.post("/api/stripe/webhook", async (c) => {
    const rawBody = await c.req.text();
    const signatureHeader = c.req.header("stripe-signature");
    const result = await stripeService.handleWebhook({
      rawBody,
      signatureHeader,
      closetRepository: deps.closetRepository,
    });
    return c.json(result, result.status as 200 | 400 | 401 | 503);
  });

  app.get("/api/pro-audit", async (c) => {
    const rawHash = c.req.query("userHash");
    const parsed = UserHashSchema.safeParse(rawHash);
    if (!parsed.success) {
      return c.json({ ok: false, error: "valid userHash query param required" }, 400);
    }

    const unlocked = await deps.closetRepository.hasProPass(parsed.data);
    if (!unlocked) {
      return c.json({ ok: true, unlocked: false });
    }

    const items = await deps.closetRepository.getAllUserItems(parsed.data);
    return c.json({
      ok: true,
      unlocked: true,
      audit: buildProClosetAudit(items),
    });
  });

  if (deps.localCutoutsDir) {
    const baseDir = path.resolve(deps.localCutoutsDir);
    app.get("/cutouts/*", async (c) => {
      const rel = c.req.path.replace(/^\/cutouts\//, "");
      const target = path.resolve(baseDir, rel);
      if (!target.startsWith(baseDir + path.sep)) {
        return c.json({ error: "invalid_path" }, 403);
      }
      try {
        const bytes = await fs.readFile(target);
        return new Response(new Uint8Array(bytes), {
          headers: { "Content-Type": "image/png" },
        });
      } catch {
        return c.json({ error: "not_found" }, 404);
      }
    });
  }

  return app;
}
