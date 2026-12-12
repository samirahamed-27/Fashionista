import { serve } from "@hono/node-server";
import { NebiusEmbeddingProvider } from "../ai/embedding-provider.js";
import { NebiusOutfitCritic } from "../ai/outfit-critic.js";
import { NebiusOutfitPlanner } from "../ai/outfit-planner.js";
import { NebiusVisionTagger } from "../ai/vision-tagger.js";
import { loadStorageConfig } from "../config/env.js";
import { PgClosetRepository } from "../db/closet-repository.js";
import { createPgPool } from "../db/pool.js";
import { SharpCutoutProcessor } from "../media/cutout-processor.js";
import { BreezeContextClient } from "../services/breeze-client.js";
import { SharpOutfitCardComposer } from "../services/outfit-card.js";
import { StripePassService } from "../services/stripe.js";
import { OpenMeteoWeatherProvider } from "../services/weather.js";
import { createStorageProvider } from "../storage/storage-provider.js";
import { createWardrobeApp } from "./app.js";

const pool = createPgPool();
const storageConfig = loadStorageConfig();
const storage = createStorageProvider(storageConfig);

const visionTagger = new NebiusVisionTagger();
const embeddingProvider = new NebiusEmbeddingProvider();
const cutoutProcessor = new SharpCutoutProcessor({ storage });
const closetRepository = new PgClosetRepository(pool);
const weatherProvider = new OpenMeteoWeatherProvider();
const breezeClient = new BreezeContextClient();
const stripeService = new StripePassService();
const outfitPlanner = new NebiusOutfitPlanner({
  embeddingProvider,
  closetRepository,
  weatherProvider,
});
const outfitCritic = new NebiusOutfitCritic({
  closetRepository,
  weatherProvider,
});
const outfitCardComposer = new SharpOutfitCardComposer({
  storage,
  localCutoutsDir: storageConfig.provider === "local" ? storageConfig.localDir : undefined,
  localPublicBaseUrl:
    storageConfig.provider === "local" ? storageConfig.publicBaseUrl : undefined,
});

const app = createWardrobeApp({
  visionTagger,
  cutoutProcessor,
  embeddingProvider,
  closetRepository,
  outfitPlanner,
  outfitCardComposer,
  outfitCritic,
  breezeClient,
  stripeService,
  localCutoutsDir: storageConfig.provider === "local" ? storageConfig.localDir : undefined,
});

const port = Number(process.env.PORT || 3000);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Fashionista Wardrobe API listening on http://localhost:${info.port}`);
});
