# Fashionista — Private AI iMessage Outfit Stylist

Fashionista is a privacy-first personal fashion stylist built for **iMessage** and an interactive **iPhone Web Simulator**. Upload photos of the clothes you already own, share your body proportions and style goals in plain English, and get outfit ideas tailored to you.

---

## What It Does

- **Real Photo Upload & AI Tagging:** Tap `+` in the iPhone simulator (or text a photo on iMessage) to upload clothing photos. Gemini Vision identifies the item, color, texture, and category—and asks you if a piece is ambiguous.
- **8-Category Wardrobe + Texture Tagging:** Organizes your closet into `Top`, `Bottom`, `Legwear (Bottom Layer)`, `Outerwear`, `One-piece`, `Shoes`, `Bag`, and `Accessory`, with automatic texture tags (`denim`, `linen`, `wool`, `knit`, `leather`, `suede`, `silk`, `sheer`, `corduroy`, `cotton`, etc.).
- **Personalized Style & Body Profile:** Describe yourself in your own words (age, gender, height, weight, body type, detailed proportions, usual clothing, and style goals). Fashionista adapts silhouettes, cuts, and layering to your frame.
- **Fashion Theory & Gen-Z Layering:** Applies the **60-30-10 Color Rule**, **Rule of Thirds**, **Sandwich Method**, **Texture Contrast**, and **Gen-Z layering** (double tops, skirts over pants, stockings/tights as bottom layers), alongside **Pinterest** and **Instagram Reels/Posts** fashion trends.
- **Private & Isolated Closets:** Each user's closet, profile, and transcript are isolated per session and never shared across visitors.

---

## Quick Start

```bash
# 1. Create your local environment file (never commit .env)
cp .env.example .env

# 2. Install dependencies
npm install

# 3. Start the server (opens at http://localhost:3000)
npm start

# 4. Run the test suite
npm test
```

### Optional Environment Keys
- `GEMINI_API_KEY`: Enables live AI outfit styling, photo vision analysis, and natural-language profile extraction.
- `NEBIUS_API_KEY` & `NEBIUS_MODEL_ID`: Optional Nebius Token Factory inference.
- `LUXOR_API_KEY`: Optional Luxor Sandbox for live Pinterest and Instagram hashtag lookups.
- `LINQ_API_KEY`, `LINQ_WEBHOOK_SECRET`, `LINQ_PHONE_E164`, `LINQ_ENABLE_REAL_REPLIES`: Connects live iMessage delivery via Linq.

---

## Using the Stylist

Just text naturally—no rigid syntax required—or use any of these quick actions:

- **Tap `+`** — Upload a clothing photo for automatic AI categorization.
- **`closet`** — View your saved clothes grouped by category with color and texture tags.
- **`remove: <item>`** — Remove a piece from your closet.
- **`vibe: <style>`** — Recreate aesthetics like `vibe: old money`, `vibe: korean minimal`, or `vibe: streetwear` from what you own.
- **`warmer` / `cooler` / `dressier` / `swap`** — Adjust the current outfit without starting over.
- **`profile`** — View or update your body & style profile (or simply reply with a paragraph describing yourself).
- **`personality:` / `humor:` / `seriousness:`** — Customize how your stylist talks (`bestie`, `editor`, `minimalist`, `hype`).
- **`refresh`** — Clear chat messages and start fresh.

---

## Privacy & Safety

- **No login wall:** Open the web demo and health endpoint immediately without signing in.
- **Hashed IDs & PII redaction:** Phone numbers and emails are stripped from transcripts, and user IDs are hashed with HMAC-SHA256.
- **iMessage safety gate:** Real outbound iMessage replies stay disabled until explicitly enabled and the user texts `START`.
