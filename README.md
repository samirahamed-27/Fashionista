# Fashionista

**Fashionista** is a privacy-first personal AI outfit stylist delivered through an interactive iPhone iMessage web simulator and live Linq iMessage integration. By uploading clothing or outfit photos, toggling a 51-item test closet, and describing your body proportions and style goals in plain English, the website builds occasion-ready outfits, multi-day weather-aware trip capsules, and outfit reviews strictly from pieces you already own—combining fashion theory (60-30-10 color rule, Rule of Thirds, Sandwich Method, texture contrast, and Gen-Z layering) with live Pinterest and Instagram trend inspiration while keeping every user's closet, profile, and chat history isolated via HMAC-SHA256 hashing and PII redaction.

---

## Codebase Walkthrough (In Execution Sequence)

### Part A: Main iMessage & Web Simulator (`npm start`)
1. **Server Entry & Routing (`src/server.js`)** — Starts the HTTP server (`createApp`), serves the web page (`GET /`), health check (`GET /api/health`), session turn/settings/profile/test-closet endpoints, web chat requests (`POST /api/brain`), and live iMessage webhooks (`POST /api/webhooks/linq`).
2. **Web UI & iPhone Simulator (`src/ui.js`)** — Renders the browser companion page (`renderCompanionPage`) with Dark / Ivory Black & White theme toggle, Stylist Settings, Personal Style & Body Profile form, 51-item Test Closet toggle, `+` photo upload/resize, and live session transcript sync.
3. **Security & Privacy Isolation (`src/security.js`, `src/linq.js`)** — `verifyLinqWebhook` verifies Linq HMAC-SHA256 webhook signatures and a 300-second replay window; `parseInboundLinqEvent` extracts inbound text/media and skips echoes; `hashPersonId` converts every `chatId` or sender handle into an isolated `u_<24hex>` ID.
4. **Closet & Command Router (`src/closet.js`)** — `ClosetStore.handleMessage` processes commands (`START`, `help`, `profile`, `settings`, `closet`, `remove:`), detects natural-language profiles (`looksLikeProfileInput`), routes uploaded photos (single-item tagging, unsure-category follow-up, multi-piece `save` breakdown vs. `review`), and manages the 8-category closet + 51-item test wardrobe.
5. **AI Stylist, Trends & Fashion Theory (`src/stylist.js`, `src/luxor.js`, `src/fashion-theory.js`, `src/inspo.js`)** — `runStylistAgent` checks for live Pinterest/Instagram trend queries (`fetchWebOutfitInspoWithLuxor` in a Luxor sandbox or cached `fetchPinterestAndInstaTrends`), applies fashion-theory and profile guardrails (`buildFashionTheoryPrompt`, `filterClosetForProfile`, `getBodyProportionGuidance`), calls Nebius/Gemini/OpenAI via `callExternalLLM`, or falls back to local NLU (`inferOccasionFromText`, `recommendOutfit`, `recreateAestheticFromCloset`).
6. **Turn Redaction & Safe Reply Delivery (`src/turns.js`, `src/linq.js`)** — `TurnMirror.record` strips phone numbers and emails (`redactPii`) before saving turns, and `sendLinqReply` keeps real outbound iMessage replies off unless `LINQ_ENABLE_REAL_REPLIES=true`, `LINQ_API_KEY` is set, and the user has sent `START`.

### Part B: Wardrobe & Vector Foundation (`npm run start:wardrobe`)
1. **Bootstrap & Config (`src/api/server.ts`, `src/config/env.ts`, `src/types/wardrobe.ts`)** — Loads validated env/DB/Nebius/storage configs (`src/config/env.ts`), shared Zod schemas and TypeScript contracts (`src/types/wardrobe.ts`), and wires all services into the Hono HTTP server.
2. **API Router & Companion HTML (`src/api/app.ts`, `src/api/companion-ui.ts`)** — Exposes `/health`, `/api/turns`, `/api/closet`, `/v1/wardrobe/ingest`, `/v1/outfits/recommend`, `/api/brain`, `/api/stylist/enrich`, `/v1/stylist/turn`, `/api/stripe/*`, `/api/pro-audit`, and `/cutouts/*`.
3. **Photo Ingestion & Transparent Cutouts (`src/pipeline/ingest-closet-photo.ts`, `src/ai/vision-tagger.ts`, `src/media/cutout-processor.ts`, `src/storage/storage-provider.ts`)** — Decodes upright images, detects multi-item bounding boxes with `NebiusVisionTagger`, crops transparent PNG garment cutouts via `SharpCutoutProcessor`, and stores them in Local, Supabase, or S3 storage.
4. **Vector Storage & Migrations (`src/ai/embedding-provider.ts`, `src/db/pool.ts`, `src/db/closet-repository.ts`, `migrations/001_init.sql`–`003`)** — Generates canonical garment embeddings (`NebiusEmbeddingProvider`) and stores/queries items, wear cooldowns, outfit logs, trip capsules, and Stripe passes in PostgreSQL + `pgvector`.
5. **Turn Orchestration, Weather & Planning (`src/services/stylist-turn.ts`, `src/services/stylist-enrichment.ts`, `src/services/weather.ts`, `src/ai/outfit-planner.ts`, `src/ai/outfit-critic.ts`, `src/ai/nebius-client.ts`, `src/services/breeze-client.ts`, `src/services/breeze-bridge.ts`)** — Routes each turn between photo ingestion, outfit critique (`NebiusOutfitCritic`), instant swap / `wearing this` / `skip` feedback, Open-Meteo trip-capsule forecasting, and hybrid pgvector + 48-hour hero-cooldown outfit planning (`NebiusOutfitPlanner`).
6. **Card Rendering & Optional Pro Audit (`src/services/outfit-card.ts`, `src/services/stripe.ts`)** — `SharpOutfitCardComposer` composes 1080×1350 flat-lay and Trip Capsule PNG cards from garment cutouts, while `StripePassService` handles the optional `$1` Pro Closet Audit pass.

### Part C: Scripts & Tests
- **Database & Smoke Scripts (`scripts/migrate.ts`, `scripts/smoke-live.ts`)** — Run SQL migrations (`npm run db:migrate`) and verify live end-to-end ingestion + outfit planning (`npm run smoke:live`).
- **Automated Tests (`test/fashionista.test.js`, `test/wardrobe-foundation.test.ts`)** — Run `npm test` to verify all 38 unit and integration tests across both servers.

---

## Visual Flowcharts

### 1. Main iMessage & Web Simulator Flow (`npm start` / `src/server.js`)

```mermaid
flowchart TD
    U1["Web Browser / iPhone Simulator (src/ui.js)"] -->|"GET /"| UI["Render Companion UI (Themes, Settings, Profile, 51-Item Test Closet)"]
    U1 -->|"POST /api/brain"| B1["Hash chatId via hashPersonId to u_24hex (src/security.js)"]
    U1 -->|"GET /api/turns, /api/settings, /api/profile, /api/test-closet"| API["Read/Update Session State"]

    U2["Live iMessage via Linq Webhook"] -->|"POST /api/webhooks/linq"| W1["verifyLinqWebhook (HMAC-SHA256 + 300s Replay Guard)"]
    W1 -->|"Invalid"| W401["401 Unauthorized"]
    W1 -->|"Valid"| W2["Deduplicate event_id & parseInboundLinqEvent (src/linq.js)"]
    W2 -->|"Outbound echo / non-message"| WIGN["200 Ignored"]
    W2 -->|"Inbound message + media"| W3["Hash senderHandle:chatId to u_24hex"]

    B1 -->|"text == refresh"| CLR["Clear TurnMirror & ClosetStore history"]
    B1 -->|"Message / Photo"| HM["ClosetStore.handleMessage (src/closet.js)"]
    W3 --> HM

    HM -->|"START / help / settings / closet / remove / profile"| CMD["Update User State or Format Closet (8 Categories + Textures)"]
    HM -->|"Natural-language bio (looksLikeProfileInput)"| PROF["extractProfileWithAI -> Gemini or Local Regex Fallback"]

    HM -->|"Photo + review intent"| REV["reviewOutfitWithGemini (60-30-10, Proportions, Upgrades)"]
    HM -->|"Photo + break down intent"| BRK["analyzeOutfitBreakdownWithGemini -> saveBreakdownItems"]
    HM -->|"Photo with no mode (multi-piece detected)"| PEND["Ask User: Reply 'save' or 'review'"]
    HM -->|"Single item photo"| TAG["analyzeClothingImageWithGemini -> Tag Label, Color, Texture, Category"]
    TAG -->|"Unsure category"| ASK["Ask User for Category"]
    TAG -->|"Confident"| ADD["Save Item to User's Isolated Closet"]

    HM -->|"Outfit request / vibe / follow-up / question"| STY["runStylistAgent (src/stylist.js)"]
    STY -->|"Trend / vibe / occasion query"| WEB{"LUXOR_API_KEY set?"}
    WEB -->|"Yes"| LUX["fetchWebOutfitInspoWithLuxor (Pinterest & IG in Luxor Sandbox)"]
    WEB -->|"No or fallback"| DDG["fetchPinterestAndInstaTrends (15m Cached DuckDuckGo Lookup)"]

    LUX --> TH["Apply Fashion Theory & Profile Guardrails (src/fashion-theory.js)"]
    DDG --> TH
    TH -->|"filterClosetForProfile + getBodyProportionGuidance"| LLM{"Nebius / Gemini / OpenAI key set?"}

    LLM -->|"Yes"| EXT["callExternalLLM (System Prompt + Closet + Profile + Inspo + 20-Turn History)"]
    LLM -->|"No or API failure"| NLU["Local Fallback: findMentionedClosetItem / inferOccasionFromText / recommendOutfit / recreateAestheticFromCloset"]

    CMD --> REC["TurnMirror.record with redactPii (src/turns.js)"]
    PROF --> REC
    REV --> REC
    BRK --> REC
    PEND --> REC
    ASK --> REC
    ADD --> REC
    EXT --> REC
    NLU --> REC

    REC -->|"Web channel"| RESP["Return JSON (reply, settings, profile, openProfile)"]
    REC -->|"Linq channel"| GATE{"LINQ_ENABLE_REAL_REPLIES=true AND LINQ_API_KEY set AND user sent START?"}
    GATE -->|"Yes"| SEND["sendLinqReply -> POST Linq Partner API v3"]
    GATE -->|"No"| SIM["Return Simulated Delivery Preview (Safe Mode)"]
```

---

### 2. Wardrobe & Vector Foundation Flow (`npm run start:wardrobe` / `src/api/server.ts`)

```mermaid
flowchart TD
    C["Client / Companion UI (src/api/companion-ui.ts)"] -->|"Hono Router (src/api/app.ts)"| R{"Route"}

    R -->|"GET /health, /api/turns, /api/closet"| Q["Query In-Memory Turns or PgClosetRepository (48h Hero Cooldown Status)"]
    R -->|"GET /cutouts/*"| FS["Serve Transparent PNG Cutouts from Local Storage"]
    R -->|"POST /api/stripe/checkout, /webhook, GET /api/pro-audit"| STR["StripePassService ($1 Pro Closet Audit Pass)"]

    R -->|"POST /v1/wardrobe/ingest"| ING["ingestClosetPhoto (src/pipeline/ingest-closet-photo.ts)"]
    ING --> DEC["decodeUprightImage -> NebiusVisionTagger (Multi-Item JSON + BBoxes)"]
    DEC --> CUT["SharpCutoutProcessor -> Transparent PNG Cutout in Local / Supabase / S3 Storage"]
    CUT --> EMB["NebiusEmbeddingProvider -> Canonical Text Embedding"]
    EMB --> DB["PgClosetRepository -> PostgreSQL + pgvector (migrations/001-003)"]

    R -->|"POST /v1/outfits/recommend"| PLN["NebiusOutfitPlanner (Weather + pgvector + 48h Hero Cooldown)"]
    R -->|"POST /api/brain, /api/stylist/enrich, /v1/stylist/turn"| ENR["StylistEnrichmentService (src/services/stylist-enrichment.ts)"]

    ENR -->|"Photo attached & photoMode=ingest"| ING
    ENR -->|"Photo attached & photoMode=compare"| CRIT["NebiusOutfitCritic (Rate Outfit + Suggest Upgrades + Flat-Lay Card)"]
    ENR -->|"Text: swap / wear / skip"| ACT["Instant Swap, Lock Wearing This, or Record Skip Feedback"]
    ENR -->|"Text matches trip / city"| TRIP["OpenMeteoWeatherProvider + Multi-Day Trip Capsule Planner"]
    ENR -->|"Occasion text (+ optional BreezeContextClient)"| REC2["OpenMeteoWeatherProvider + NebiusOutfitPlanner"]

    CRIT --> CARD["SharpOutfitCardComposer (1080x1350 Flat-Lay or Trip Capsule PNG)"]
    ACT --> CARD
    TRIP --> CARD
    REC2 --> CARD
    CARD --> OUT["Return Suggested Text, Items, Missing Piece, Card Media URL & Telemetry"]
```

---

## Top 10 Frequently Asked Questions (FAQ)

### 1. How does Fashionista know what clothes I own without making items up?
You add your clothes by uploading photos (using `+` in the web simulator or MMS on iMessage), typing `photo: <item>`, or toggling the 51-item Test Closet in the simulator. Vision tagging (`analyzeClothingImageWithGemini` and `analyzeOutfitBreakdownWithGemini` in `src/stylist.js`) classifies each piece across 8 categories (`top`, `bottom`, `legwear`, `outerwear`, `onepiece`, `shoes`, `bag`, `accessory`) with color and texture metadata, and outfit recommendations only select from your saved closet (`src/closet.js` / `src/db/closet-repository.ts`).

### 2. Is my closet and chat history kept private from other users?
Yes. Every session and sender is isolated using an HMAC-SHA256 hash (`hashPersonId` in `src/security.js` / `hashUserId` in `src/config/env.ts` producing `u_<24hex>`). `TurnMirror` (`src/turns.js`) redacts phone numbers and email addresses before storing turns, and live outbound iMessage replies via Linq remain disabled unless `LINQ_ENABLE_REAL_REPLIES=true`, `LINQ_API_KEY` is configured, and the user explicitly texts `START` (`src/linq.js`).

### 3. Can I run and test the app without external AI or payment API keys?
Yes. When `NEBIUS_API_KEY`, `GEMINI_API_KEY`, or `OPENAI_API_KEY` is set, `runStylistAgent` (`src/stylist.js`) uses the configured LLM (and optional `LUXOR_API_KEY` for live Pinterest/Instagram trend lookups). Without external keys, it falls back to the built-in local NLU stylist (`inferOccasionFromText`, `ClosetStore.recommendOutfit`, `recreateAestheticFromCloset`, and `extractProfileLocally`). Stripe (`src/services/stripe.ts`) is also optional, keeping core styling free when unset.

### 4. How does Fashionista personalize outfits to my body type and style goals?
You can fill out the Personal Style & Body Profile card (`GET`/`POST /api/profile`) or simply describe yourself in chat (age, gender, height, weight, body type, proportions, usual clothes, and style goal). `src/fashion-theory.js` filters incompatible sample items (`filterClosetForProfile`) and applies body-proportion guidance (`getBodyProportionGuidance`) alongside the 60-30-10 color rule, Rule of Thirds, Sandwich Method, texture contrast, and Gen-Z layering rules.

### 5. What happens when I upload a full-outfit photo or ask for trip packing?
In the iMessage/simulator server (`src/closet.js`), uploading a multi-piece outfit lets you choose between breaking it down into individual saved closet pieces (`save`) or getting a full fit critique (`review`). In the Wardrobe & Vector Foundation server (`src/api/server.ts`, `src/services/stylist-enrichment.ts`), uploaded photos are cropped into transparent PNG cutouts (`SharpCutoutProcessor`), outfit and trip-packing requests incorporate Open-Meteo forecasts (`src/services/weather.ts`) plus a 48-hour hero item cooldown, and `SharpOutfitCardComposer` builds 1080x1350 flat-lay or Trip Capsule PNG cards.

### 6. Can I customize how the stylist talks to me?
Yes. In the Stylist Settings panel on the web UI (`GET`/`POST /api/settings` in `src/server.js`) or directly in chat (`src/closet.js`), you can set `personality` (`bestie`, `editor`, `minimalist`, `hype`), `humor` (`low`, `medium`, `high`), and `seriousness` (`chill`, `balanced`, `strict`) for your session.

### 7. How can I adjust an outfit without starting over?
After receiving an outfit, send `warmer`, `cooler`, `dressier`, or `swap` in the iMessage/web simulator (`src/closet.js`) to add warmth, lighten layers, dress it up, or rotate pieces. In the Wardrobe & Vector API (`src/services/stylist-enrichment.ts`), you can also do instant swaps, lock in an outfit with `wearing this`, or send `skip` negative feedback to filter out pieces you didn't like.

### 8. How does Fashionista pull Pinterest and Instagram outfit trends?
When you ask for a vibe (`vibe: old money`, `korean minimal`, `streetwear`, `coastal linen`, `monochrome`) or mention Pinterest/Instagram/Reels/OOTD/GRWM (`isWebInspoQuery` in `src/luxor.js`), Fashionista runs trend searches inside an isolated Luxor Linux sandbox (`fetchWebOutfitInspoWithLuxor` when `LUXOR_API_KEY` is set) or a 15-minute cached fallback (`fetchPinterestAndInstaTrends`). Without external keys, `recreateAestheticFromCloset` (`src/inspo.js`) recreates the vibe locally—always using only items in your closet.

### 9. What is the difference between `npm start` and `npm run start:wardrobe`?
`npm start` launches the Node HTTP server (`src/server.js`) with in-memory per-user closets, the iPhone simulator UI (`src/ui.js`), Linq webhooks, and optional Gemini/OpenAI/Nebius/Luxor calls—no database required. `npm run start:wardrobe` runs the compiled Hono + PostgreSQL + pgvector server (`src/api/server.ts`) with persistent embeddings (`migrations/001_init.sql`–`003`), Sharp PNG cutout and flat-lay card generation, Open-Meteo forecasts, and optional Stripe Pro Audit routes.

### 10. How are uploaded garment images stored and how do I reset a session?
In the Wardrobe API, `STORAGE_PROVIDER=local` stores transparent PNG cutouts under `./data/cutouts` and serves them via `GET /cutouts/*` (`src/api/app.ts`), while `supabase` and `s3` storage providers are also supported via `.env`. You can initialize Postgres tables with `npm run db:migrate` (`scripts/migrate.ts`), and in chat you can text `refresh` (or tap `↻` in the simulator) anytime to clear your active conversation turns and history.
