import fs from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { hashUserId } from "../config/env.js";
import { ingestClosetPhoto } from "../pipeline/ingest-closet-photo.js";
import type { BreezeContextProvider } from "../services/breeze-client.js";
import type { OutfitCardComposer } from "../services/outfit-card.js";
import { StylistEnrichmentService } from "../services/stylist-enrichment.js";
import { handleStylistMessage } from "../services/stylist-turn.js";
import {
  UserHashSchema,
  type ClosetRepository,
  type CutoutProcessor,
  type EmbeddingProvider,
  type OutfitPlanner,
  type VisionTagger,
} from "../types/wardrobe.js";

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

const StylistTurnBodySchema = z
  .object({
    senderId: z.string().min(1).optional(),
    userHash: UserHashSchema.optional(),
    text: z.string().default(""),
    imageUrls: z.array(z.string().url()).optional(),
    defaultCity: z.string().trim().min(1).optional(),
    externalContext: z.record(z.string(), z.unknown()).optional(),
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
  breezeClient?: BreezeContextProvider;
  localCutoutsDir?: string;
}

export function createWardrobeApp(deps: WardrobeAppDeps): Hono {
  const app = new Hono();

  app.get("/health", (c) => {
    return c.json({ ok: true, service: "fashionista-wardrobe-api" });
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
      breezeClient: deps.breezeClient,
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
        defaultCity,
        externalContext,
      } = parsed.data;
      const resolvedHash = userHash ?? hashUserId(senderId!);

      const enrichment = await enrichmentService.enrichTurn({
        userHash: resolvedHash,
        text,
        imageUrls,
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

      const { senderId, userHash, text, imageUrls, defaultCity } = parsed.data;
      const resolvedHash = userHash ?? hashUserId(senderId!);

      const outcome = await handleStylistMessage(
        {
          userHash: resolvedHash,
          text,
          imageUrls,
          defaultCity,
        },
        {
          visionTagger: deps.visionTagger,
          cutoutProcessor: deps.cutoutProcessor,
          embeddingProvider: deps.embeddingProvider,
          closetRepository: deps.closetRepository,
          outfitPlanner: deps.outfitPlanner,
          outfitCardComposer: cardComposer,
          breezeClient: deps.breezeClient,
        },
      );

      return c.json({ ok: true, ...outcome });
    });
  }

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
