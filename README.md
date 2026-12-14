# Fashionista — Private AI iMessage Wardrobe & Outfit Stylist

Fashionista is a privacy-first personal fashion stylist built for **iMessage (Linq Partner API v3)** and a companion web tester. Users text photos of their clothes to build an isolated private closet, then text any occasion, trip, or mirror selfie to get weather-aware outfits, multi-day packing capsules, and visual `1080×1350` flat-lay cards from the clothes they already own.

---

## Architecture Overview

The repository contains two co-existing, non-overlapping layers:

1. **Linq iMessage & Simulator Layer (`src/*.js` — `npm start`)**
   - [src/server.js](src/server.js), [src/linq.js](src/linq.js), [src/stylist.js](src/stylist.js), [src/closet.js](src/closet.js), [src/outfitImage.js](src/outfitImage.js), [src/turns.js](src/turns.js), [src/security.js](src/security.js), [src/ui.js](src/ui.js)
   - Handles Linq webhook signature verification (`HMAC-SHA256` + 300s replay guard + deduplication), `START` safety gating before outbound iMessage replies, per-user redacted transcripts, Gemini/SVG lookbook previews, and the interactive iPhone simulator UI.

2. **Postgres `pgvector` Wardrobe, Weather, Flat-Lay & Critic Layer (`src/**/*.ts` — `npm run start:wardrobe`)**
   - Powered by **Hono**, **PostgreSQL + `pgvector`**, **Nebius Token Factory** (OpenAI-compatible SDK), **Open-Meteo**, **`sharp`**, and pluggable **StorageProvider** (`local` | `supabase` | `s3`).
   - Can run standalone or enrich the reply layer non-destructively via [src/services/breeze-bridge.ts](src/services/breeze-bridge.ts) and [src/services/breeze-client.ts](src/services/breeze-client.ts).

```mermaid
flowchart LR
  User["iMessage (Linq) / Web Tester"] -->|"Photo / Text / 1-2 / WEAR / SKIP"| API["Hono API (src/api/app.ts)"]
  API -->|"Hash ID u_<24hex>"| Privacy["HMAC-SHA256 + PII Redaction"]
  API -->|"Photo: Save to Closet"| Ingest["ingestClosetPhoto"]
  Ingest -->|"Detect items + bboxes"| Vision["Nebius Vision (NEBIUS_VISION_MODEL_ID)"]
  Ingest -->|"Crop + Cutout PNG"| SharpCut["SharpCutoutProcessor -> StorageProvider"]
  Ingest -->|"Canonical Text -> 1536d Vector"| Embed["NebiusEmbeddingProvider (15m LRU Cache)"]
  SharpCut & Embed -->|"Transactional INSERT"| PG[("PostgreSQL + pgvector HNSW")]

  API -->|"Photo: Compare & Improve"| Critic["NebiusOutfitCritic"]
  Critic -->|"Rate 1-10 + Real Closet Upgrades"| Card["SharpOutfitCardComposer (1080x1350 PNG)"]

  API -->|"Occasion / Trip Query"| Planner["NebiusOutfitPlanner"]
  Planner -->|"City + 1-7d Forecast"| Weather["Open-Meteo (30m Cache)"]
  Planner -->|"48h Hero Cooldown + Freshness"| PG
  Planner -->|"6s Timeout JSON Selection"| Card
  Card -->|"Upload PNG + Log"| PG
```

---

## How the Application Works (End-to-End Workflows)

### 1. Privacy & User Isolation (`src/config/env.ts`, `src/security.js`)
- Raw phone numbers and email addresses are never stored in `closet_items`, `outfit_logs`, or public turn logs.
- Every sender ID or `chatId` is converted into an irreversible `u_<24hex>` identifier using `HMAC-SHA256` (`HASH_SECRET`), and `redactPii()` strips phone/email patterns from transcripts.

### 2. Multi-Item Wardrobe Photo Ingestion (`src/pipeline/ingest-closet-photo.ts`)
When a user sends a clothing photo (`imageUrl` or `imageBase64` with `photoMode: "ingest"` or `"auto"` without critique intent):
1. **Deduplication**: Computes the source URI / SHA-256 (`inline://sha256-...`) and skips duplicate processing if already saved for that `user_hash`.
2. **Vision Detection + Single EXIF Decode**: `NebiusVisionTagger` (`NEBIUS_VISION_MODEL_ID`) detects **all garments** in a single photo using strict JSON Schema + Zod validation (`category`, `sub_type`, `colors`, `pattern`, `fabric`, `formality 1–5`, `weather_tags`, `style_tags`, normalized `bbox`), while `decodeUprightImage` normalizes EXIF rotation once.
3. **Parallel Crop, Cutout & Embedding**: Each garment is processed concurrently via `Promise.all`:
   - `SharpCutoutProcessor` clamps `bbox`, crops with padding, resizes `≤ 600px`, removes backdrop (`REMBG_API_URL` if configured, or local uniform-corner `sharp` alpha fallback), and uploads the PNG via `StorageProvider`.
   - `buildCanonicalSearchText()` builds a structured description and `NebiusEmbeddingProvider` embeds it into `vector(1536)` (`Qwen/Qwen3-Embedding-8B`, cached for 15 minutes).
4. **Transactional Insert**: All detected garments are written atomically (`BEGIN ... COMMIT`) into `closet_items`.

### 3. Live Weather + Hybrid Vector Retrieval + Outfit Recommendation (`src/ai/outfit-planner.ts`, `src/services/weather.ts`)
When a user asks for an outfit (e.g., `"rooftop dinner in San Francisco tonight"`):
1. **Context & Weather**: `extractOccasionAndCity()` extracts occasion, city, and day offset; `OpenMeteoWeatherProvider` geocodes the city and fetches weather (`tempC`, `feelsLikeC`, `precipProb`, `conditionLabel`, `weatherTag`: `hot | warm | mild | cold | rain`) with a 30-minute cache and `2.5s` timeout fallback. Optionally fetches read-only context from `BREEZE_API_URL`.
2. **48-Hour Hero Cooldown & Freshness Rotation**: `PgClosetRepository.findCandidateItems()` scopes by `user_hash = $1`, filters by `weather_tags` / `formality`, enforces a **48-hour cooldown** on hero pieces (`top`, `dress`, `outerwear`) with graceful single-item fallback, and sorts bottoms/shoes by `last_worn_at ASC NULLS FIRST, wear_count ASC` alongside cosine distance (`embedding <=> $2::vector`).
3. **LLM Selection & Missing Piece Detection**: `NEBIUS_MODEL_ID` (6s `AbortController` timeout, strict `OutfitSelectionSchema`) picks 1 cohesive outfit from real candidate UUIDs, writes 2 short `suggestedLines`, proposes up to 2 `swapOptions`, avoids recently skipped combos (`accepted = false`), and identifies a structured `missingPiece` (`{ itemName, reason, styleMatchTip }`).
4. **1080×1350 Flat-Lay Card**: `SharpOutfitCardComposer` ([src/services/outfit-card.ts](src/services/outfit-card.ts)) downloads the selected garment cutouts concurrently, composites them onto a `#F7F5F0` editorial `1080×1350` PNG with header weather pill and `"Reply 1 for … · 2 for … · WEAR to save"` footer, and uploads it via `StorageProvider`.

### 4. Instant Quick-Swap, Wear Lock-In & Skip Feedback (`src/services/stylist-enrichment.ts`)
- **Reply `"1"` or `"2"` (Zero LLM Call)**: Loads the latest `outfit_logs` row, swaps the item in that slot, re-renders **only** the Sharp `1080×1350` card (~100–250ms), and updates `outfit_logs`.
- **Reply `"wear"` / `"wearing"` / `"lock"` / `"wearing this"`**: Sets `outfit_logs.accepted = true` and increments `wear_count` + `last_worn_at = now()` on those `closet_items` so hero tops/dresses/outerwear enter the 48-hour cooldown.
- **Reply `"skip"` / `"dislike"` / `"pass"` / `"nope"`**: Sets `outfit_logs.accepted = false` so the planner avoids repeating that combination on the next turn.

### 5. Trip Packing Mode (`detectTripIntent` + `planTripCapsule`)
- Requests like `"3-day work trip to London"` or `"weekend in Goa"` trigger multi-day Open-Meteo forecasting (`1–7` days).
- `OutfitPlanner.planTripCapsule()` selects **5–6 versatile pieces** that mix-and-match into `days` distinct daily outfits, surfaces weather/occasion `missingPiece` gaps, logs to `trip_capsules`, and renders a `1080×1350` **Capsule Packing Card** with a `"Day 1 / Day 2 / Day 3"` strip.

### 6. Outfit Critic — Upload & Compare (`src/ai/outfit-critic.ts`, `src/api/companion-ui.ts`)
- Inside `#demo-form` on `GET /`, users can click `📷`, drag-and-drop, or paste an outfit photo (compressed client-side on `<canvas>` to `≤ 1024px` JPEG) and choose **Compare & Improve** or **Save to Closet**.
- `NebiusOutfitCritic` (`NEBIUS_VISION_MODEL_ID`, 6s timeout) rates the uploaded outfit `1–10`, explains what works, suggests 1–2 upgrades referencing real saved `closet_items` UUIDs, and renders an upgraded flat-lay card.

### 7. Optional \$1 Pro Closet Audit & Tip Pass (`src/services/stripe.ts`)
- All core features (`GET /`, `START`, `POST /api/brain`) are **100% free** with no login or paywall.
- When `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are configured, `POST /api/stripe/checkout` creates an optional \$1.00 USD Checkout Session, `POST /api/stripe/webhook` verifies `Stripe-Signature` and records `pro_passes`, and `GET /api/pro-audit` unlocks a category/formality/weather coverage breakdown.

---

## Database Schema (`migrations/`)

- **[001_init.sql](migrations/001_init.sql)**: `closet_items` (`vector(1536)` with HNSW `vector_cosine_ops` `(m=16, ef_construction=64)`, `(user_hash, category)` B-tree, GIN on `metadata`, reserved `visual_embedding vector(512)`), `outfit_logs`, and `conversation_turns`.
- **[002_outfit_logs_extensions.sql](migrations/002_outfit_logs_extensions.sql)**: Adds `selected_items`, `swap_options`, and `card_image_url` to `outfit_logs`.
- **[003_trip_capsules_and_pro_passes.sql](migrations/003_trip_capsules_and_pro_passes.sql)**: Adds `trip_capsules` and `pro_passes`.

---

## Key API Routes (`src/api/app.ts`)

| Method & Path | Purpose |
| --- | --- |
| `GET /` | Free companion UI with photo uploader, live telemetry pill, closet grid & optional \$1 tip |
| `GET /health` | Service health check |
| `GET /api/closet?chatId=...` | Private closet items with `wearCount` and 48h `inCooldown` badge |
| `GET /api/turns?chatId=...` | Per-user redacted recent transcript (max 5 turns) |
| `POST /api/brain` | Unified tester endpoint (text, `imageBase64`, `imageUrls`, `photoMode`, trips, swaps, wear/skip) |
| `POST /api/stylist/enrich` | Non-destructive enrichment endpoint for `breeze` / Linq reply layers |
| `POST /v1/wardrobe/ingest` | Direct multi-item photo ingestion |
| `POST /v1/outfits/recommend` | Direct weather-aware outfit recommendation |
| `POST /v1/stylist/turn` | Unified turn handler |
| `POST /api/stripe/checkout` | Optional \$1.00 Stripe Checkout session (`{ enabled: false }` if unconfigured) |
| `POST /api/stripe/webhook` | Stripe webhook receiver (`checkout.session.completed` → `pro_passes`) |
| `GET /api/pro-audit?userHash=...` | Full closet gap audit when Pro Pass is unlocked |

---

## Setup, Commands & Testing

```bash
# 1. Configure environment (never commit .env)
cp .env.example .env

# 2. Install dependencies
npm install

# 3. Run PostgreSQL + pgvector migrations
npm run db:migrate

# 4. Typecheck, build, and run all tests
npm run typecheck
npm run build
npm test

# 5. Start servers
npm start               # Linq iMessage & iPhone Simulator server (src/server.js)
npm run start:wardrobe  # TypeScript Postgres/pgvector + Sharp + Nebius API (dist/api/server.js)
npm run smoke:live      # Live end-to-end smoke check against .env Postgres + Nebius
```

---

## How It All Works (Summary)

In short, Fashionista works like a personal stylist living inside iMessage and the web companion app while keeping every user's wardrobe strictly private behind an irreversible `u_<24hex>` hash. When you send a photo of your clothes, the vision model splits out every visible garment, crops and saves clean PNG cutouts, and indexes their style descriptions as `1536`-dimensional vectors in PostgreSQL (`pgvector`). Whenever you text where you are going—whether a dinner tonight or a multi-day trip—the app pulls live Open-Meteo weather, filters out hero tops, dresses, or outerwear worn in the last 48 hours, retrieves the best-matching pieces from your closet, and sends back a `1080×1350` flat-lay outfit card with one-tap `"1"`/`"2"` swaps, `"wear"` tracking, `"skip"` feedback, and photo-based `"Compare & Improve"` outfit upgrades.

