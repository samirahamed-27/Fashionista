# Fashionista — Project Flowcharts

## 1. Main iMessage & Web Simulator Flow (`npm start` / `src/server.js`)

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

## 2. Wardrobe & Vector Foundation Flow (`npm run start:wardrobe` / `src/api/server.ts`)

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
