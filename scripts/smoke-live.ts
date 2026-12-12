import fs from "node:fs/promises";
import sharp from "sharp";
import { NebiusEmbeddingProvider } from "../src/ai/embedding-provider.js";
import { NebiusOutfitPlanner } from "../src/ai/outfit-planner.js";
import { NebiusVisionTagger } from "../src/ai/vision-tagger.js";
import {
  hashUserId,
  loadDatabaseConfig,
  loadNebiusConfig,
  loadStorageConfig,
} from "../src/config/env.js";
import { PgClosetRepository } from "../src/db/closet-repository.js";
import { createPgPool, runSqlMigrations } from "../src/db/pool.js";
import { SharpCutoutProcessor } from "../src/media/cutout-processor.js";
import { ingestClosetPhoto } from "../src/pipeline/ingest-closet-photo.js";
import { createStorageProvider } from "../src/storage/storage-provider.js";

async function buildSampleWardrobeImage(): Promise<Buffer> {
  // Create a clean 800x800 synthetic flat-lay (blue shirt + dark trousers)
  const shirtSvg = `
    <svg width="800" height="800" xmlns="http://www.w3.org/2000/svg">
      <rect width="800" height="800" fill="#f7f7f5"/>
      <rect x="200" y="80" width="400" height="300" rx="20" fill="#234e8c"/>
      <rect x="240" y="420" width="320" height="320" rx="12" fill="#2b2d34"/>
    </svg>
  `;
  return sharp(Buffer.from(shirtSvg)).jpeg().toBuffer();
}

async function main() {
  loadDatabaseConfig();
  loadNebiusConfig();
  const storageConfig = loadStorageConfig();

  const pool = createPgPool();
  try {
    const applied = await runSqlMigrations(pool);
    console.log("Migrations verified:", applied);

    const storage = createStorageProvider(storageConfig);
    const visionTagger = new NebiusVisionTagger();
    const embeddingProvider = new NebiusEmbeddingProvider();
    const cutoutProcessor = new SharpCutoutProcessor({ storage });
    const closetRepository = new PgClosetRepository(pool);
    const outfitPlanner = new NebiusOutfitPlanner({
      embeddingProvider,
      closetRepository,
    });

    const imagePath = process.argv[2];
    const imageBuffer = imagePath
      ? await fs.readFile(imagePath)
      : await buildSampleWardrobeImage();

    const userHash = hashUserId("smoke-live-user@example.com");
    console.log("Running live ingestion for:", userHash);

    const ingested = await ingestClosetPhoto(
      {
        userHash,
        imageBuffer,
        mimeType: "image/jpeg",
      },
      {
        visionTagger,
        cutoutProcessor,
        embeddingProvider,
        closetRepository,
      },
    );

    console.log("Ingested items:", ingested.items.length);
    console.log("Vision telemetry:", ingested.telemetry.vision);
    console.log("Embedding telemetries:", ingested.telemetry.embeddings);

    const outfit = await outfitPlanner.recommendOutfit({
      userHash,
      occasionText: "smart casual dinner with friends",
      weatherContext: {
        tempC: 18,
        condition: "clear evening",
        weatherTag: "mild",
      },
    });

    console.log("Outfit log ID:", outfit.data.outfitLogId);
    console.log("Selected items:", outfit.data.selectedItems.map((i) => `${i.category}:${i.metadata.sub_type}`));
    console.log("Stylist lines:", outfit.data.selection.suggestedLines);
    console.log("Swap options:", outfit.data.selection.swapOptions);
    console.log("Missing piece:", outfit.data.selection.missingPiece);
    console.log("LLM telemetry:", outfit.telemetry);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Live smoke failed:", err);
  process.exit(1);
});
