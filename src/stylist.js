import { fetchPinterestAndInstaTrends, fetchWebOutfitInspoWithLuxor, isWebInspoQuery } from "./luxor.js";
import { buildFashionTheoryPrompt, filterClosetForProfile, getBodyProportionGuidance, VALID_CATEGORIES } from "./fashion-theory.js";

/**
 * Fashionista Stylist Agent
 * - Uses Gemini or OpenAI when an API key is configured in env.
 * - Always provides a rich, typo-tolerant local fashion & outfit NLU engine
 *   so any free-form occasion ("friends burthday"), closet pairing question,
 *   or general fashion question works out of the box without preset prompts.
 */

const OCCASION_PATTERNS = [
  {
    regex: /(wedding|reception|gala|black tie|bridal|engagement)/,
    tags: ["formal", "smart"],
    label: "wedding",
    fallbackTip: "text a photo of a blazer, dress, or formal shoes to unlock wedding outfits",
  },
  {
    regex: /(birthd|burthd|bday|b-day|party|celebrat|club|bar|drinks|rooftop|lounge|concert|festival|night out|date|dinner|anniversary)/,
    tags: ["smart", "casual", "evening"],
    label: null, // use user's own phrasing when available
    defaultLabel: "a night out",
    fallbackTip: "text a photo of a nice top, dress, or jacket to build your look",
  },
  {
    regex: /(office|work|meeting|interview|presentation|conference|networking|client|corporate|internship)/,
    tags: ["formal", "smart", "work"],
    label: "office / meeting",
    fallbackTip: "text a photo of a button-down shirt, blazer, or trousers",
  },
  {
    regex: /(gym|workout|run|fitness|pilates|yoga|hike|hiking|trail|sport)/,
    tags: ["athletic", "sport"],
    label: "gym / workout",
    fallbackTip: "text a photo of athletic wear or running shoes",
  },
  {
    regex: /(ski|snow|mountain|blizzard|freezing|subzero)/,
    tags: ["winter", "snow", "thermal"],
    label: "ski trip",
    fallbackTip: "text a photo of a winter parka, thermal top, or snow boots",
  },
  {
    regex: /(graduation|ceremony|church|temple|mosque|family dinner|thanksgiving|holiday|brunch|museum|gallery)/,
    tags: ["smart", "formal", "casual"],
    label: null,
    defaultLabel: "the occasion",
    fallbackTip: "text a photo of a clean shirt, chinos, dress, or blazer",
  },
  {
    regex: /(coffee|casual|weekend|errand|hangout|chill|mall|movie|park|picnic|travel|flight|airport|beach)/,
    tags: ["casual", "everyday"],
    label: null,
    defaultLabel: "a casual hangout",
    fallbackTip: "text a photo of a t-shirt, jeans, or sneakers",
  },
];

function extractOccasionPhrase(text) {
  const cleaned = text
    .replace(/^(what should i wear (to|for)|what do i wear (to|for)|outfit for|dress for|going to|i('m| am) going to|heading to|i have|for)\s+/i, "")
    .replace(/[?!.]+$/g, "")
    .trim();
  return cleaned.length > 0 && cleaned.length <= 60 ? cleaned : null;
}

export function inferOccasionFromText(text) {
  const lower = String(text || "").toLowerCase().trim();
  if (!lower) return null;
  if (/\b(break\s*down|breakdown|add\s*(?:it|this|pieces)?\s*to\s*(?:my\s*)?closet|save\s*to\s*closet|review\s*(?:this|my|the)?\s*(?:fit|outfit))\b/i.test(lower)) {
    return null;
  }

  for (const rule of OCCASION_PATTERNS) {
    if (rule.regex.test(lower)) {
      const phrase = extractOccasionPhrase(text);
      return {
        tags: rule.tags,
        label: rule.label || phrase || rule.defaultLabel,
        fallbackTip: rule.fallbackTip,
      };
    }
  }

  // If the user is clearly asking for an outfit or naming an event/place,
  // treat it as a smart-casual occasion rather than rejecting it.
  const looksLikeOutfitRequest =
    /(wear|outfit|dress|attire|fit|look|going to|heading to|invited to|event|trip|dinner|lunch|evening)/i.test(lower);
  const isShortEventPhrase = lower.split(/\s+/).length <= 5 && !/^(hi|hey|hello|help|thanks|thank you|\?+)$/i.test(lower);

  if (looksLikeOutfitRequest || isShortEventPhrase) {
    const phrase = extractOccasionPhrase(text) || lower;
    return {
      tags: ["smart", "casual", "formal"],
      label: phrase,
      fallbackTip: "text a photo of a top, bottom, or jacket so I can style it for you",
    };
  }

  return null;
}

function answerGeneralFashionQuestion(text, userItems) {
  const lower = text.toLowerCase();

  // 1. Color pairing questions
  if (/(color|colour|match|go with|pair with|goes with)/i.test(lower)) {
    if (/navy/.test(lower)) {
      return "Navy is one of the easiest colors to style—it pairs effortlessly with crisp white, olive green, khaki/tan, grey, burgundy, and brown leather or suede.";
    }
    if (/olive|green/.test(lower)) {
      return "Olive goes really well with white, cream, black, navy, denim, and warm browns like tan or suede loafers.";
    }
    if (/black/.test(lower)) {
      return "Black works with almost everything: white and grey for sharp contrast, camel/tan to soften it, or deep jewel tones like burgundy and forest green.";
    }
    if (/white|cream/.test(lower)) {
      return "White and cream are clean anchors—pair them with navy, olive, charcoal, denim, or earth tones, and let your shoes or jacket bring the contrast.";
    }
    return "A good rule of thumb: stick to 1–2 neutral anchors (like navy, white, charcoal, olive, or denim) and add one texture or accent piece—like suede shoes or a structured jacket—so it looks intentional without clashing.";
  }

  // 2. Closet gap / "what am I missing" questions
  if (/(missing|need|buy|shop|gap|add next|should i get)/i.test(lower)) {
    const cats = new Set(userItems.map((i) => i.category));
    const missing = [];
    if (!cats.has("outerwear")) missing.push("a versatile jacket or blazer (great for layering)");
    if (!cats.has("top")) missing.push("a clean everyday top or button-down");
    if (!cats.has("bottom")) missing.push("a pair of dark jeans or chinos");
    if (!cats.has("shoes")) missing.push("a clean pair of sneakers or loafers");
    if (missing.length === 0) {
      return `You've actually got all the core bases covered across your ${userItems.length} saved items! If you want to level up, a textured knit, a casual overshirt, or a dressier shoe gives you even more range.`;
    }
    return `Looking at your ${userItems.length} saved item(s), the biggest upgrade would be ${missing.join(" and ")}. Text a photo whenever you add one!`;
  }

  // 3. Shoe / styling / sneaker etiquette questions
  if (/(sneaker|shoe|shoes|loafer|boot|heel)/i.test(lower)) {
    return "Clean minimalist sneakers work great for casual hangouts, coffee, and relaxed birthday dinners—just keep them scuff-free. If the spot is upscale or formal, swap to loafers, boots, or heels to instantly sharpen the same outfit.";
  }

  // 4. Greeting / help
  if (/^(hi|hey|hello|yo|sup|help|what can you do)/i.test(lower.trim())) {
    return "Hey! Tell me anywhere you're headed (like 'friends birthday', 'office', or 'rooftop drinks'), ask any fashion question, or text a photo of your clothes to add them to your private closet.";
  }

  return null;
}

function findMentionedClosetItem(text, userItems) {
  const lower = text.toLowerCase();
  return userItems.find((item) => {
    const clean = item.label.replace(/^\[SIMULATED SAMPLE\]\s*/i, "").toLowerCase();
    const words = clean.split(/\s+/).filter((w) => w.length >= 4);
    return words.some((w) => lower.includes(w));
  });
}

const PERSONALITY_PROMPTS = {
  bestie: "You are Fashionista, a warm, supportive best-friend stylist texting a close friend.",
  editor: "You are Fashionista, a sharp, sophisticated Vogue-style fashion editor with refined taste.",
  minimalist: "You are Fashionista, a crisp, ultra-concise minimalist stylist who values clean lines and zero fluff.",
  hype: "You are Fashionista, an energetic, confident hype-stylist who makes the user feel like a million bucks.",
};

const HUMOR_PROMPTS = {
  low: "Keep humor minimal and straightforward; no jokes or puns.",
  medium: "Include a light, natural touch of wit when it fits.",
  high: "Be playfully witty and drop clever, light-hearted fashion banter.",
};

const SERIOUSNESS_PROMPTS = {
  chill: "Keep the vibe relaxed, casual, and conversational.",
  balanced: "Balance friendly warmth with practical styling advice.",
  strict: "Be direct, disciplined, and strict about dress codes, proportions, and polish.",
};

async function callExternalLLM({ text, userItems, apiKey, provider, settings = {}, profile = {}, history = [], webInspo = null }) {
  const filteredItems = filterClosetForProfile(userItems, profile);
  const closetList =
    filteredItems.length > 0
      ? filteredItems.map((i) => `- ${i.label.replace(/^\[SIMULATED SAMPLE\]\s*/i, "")} (${i.category}, color: ${i.color || "neutral"}, texture: ${i.texture || "cotton"}, tags: ${(i.tags || []).join("/")})`).join("\n")
      : "(Closet is currently empty)";

  const personalityLine = PERSONALITY_PROMPTS[settings.personality] || PERSONALITY_PROMPTS.bestie;
  const humorLine = HUMOR_PROMPTS[settings.humor] || HUMOR_PROMPTS.medium;
  const seriousnessLine = SERIOUSNESS_PROMPTS[settings.seriousness] || SERIOUSNESS_PROMPTS.balanced;

  const profileLines = [
    profile.gender ? `Gender: ${profile.gender}` : null,
    profile.age ? `Age: ${profile.age}` : null,
    profile.height ? `Height: ${profile.height}` : null,
    profile.weight ? `Weight: ${profile.weight}` : null,
    profile.bodyType ? `Body type: ${profile.bodyType}` : null,
    profile.detailedBodyType ? `Detailed proportions: ${profile.detailedBodyType}` : null,
    profile.usualClothing ? `Usually wears: ${profile.usualClothing}` : null,
    profile.styleGoal ? `How they want to change their style: ${profile.styleGoal}` : null,
  ].filter(Boolean);

  const profileBlock =
    profileLines.length > 0
      ? `\n\nUser Personal Profile (tailor fits, proportions, silhouettes, and styling direction to this person):\n${profileLines.map((l) => `- ${l}`).join("\n")}`
      : "";

  const inspoParts = [];
  if (webInspo?.ok) {
    if (webInspo.pinterest?.length > 0) {
      inspoParts.push(`Live Pinterest outfit inspo (via Luxor sandbox):\n${webInspo.pinterest.map((s) => `- ${s}`).join("\n")}`);
    }
    if (webInspo.instagram?.length > 0) {
      inspoParts.push(`Live Instagram Reels & Posts fashion hashtag trends (via Luxor sandbox):\n${webInspo.instagram.map((s) => `- ${s}`).join("\n")}`);
    }
    if (inspoParts.length === 0 && webInspo.snippets?.length > 0) {
      inspoParts.push(`Live web inspiration (via Luxor sandbox):\n${webInspo.snippets.map((s) => `- ${s}`).join("\n")}`);
    }
  }
  const inspoBlock = inspoParts.length > 0 ? `\n\n${inspoParts.join("\n\n")}` : "";

  const fashionTheoryBlock = buildFashionTheoryPrompt(profile);

  const systemPrompt = [
    personalityLine,
    humorLine,
    seriousnessLine,
    "MANDATORY PERSONALIZATION RULE: Always read the User Personal Profile below FIRST before picking any clothes. Strictly respect their gender (e.g., if male, NEVER suggest dresses, skirts, stockings, heels, corsets, or women's footwear), age, height, weight, body type, detailed proportions, usual clothing, and style goal.",
    "Understand the user's occasion, mood, weather, or style inspiration naturally—never require special commands or rigid phrasing.",
    "When recommending an outfit, ONLY use items listed in their Private Closet below (never invent clothes they do not own). If their closet is missing something essential for that occasion, tell them honestly what is missing.",
    "",
    "FASHION THEORY, COLOR THEORY, PROPORTIONS & GEN-Z LAYERING:",
    fashionTheoryBlock,
    "",
    "Choose the single best outfit (or 2 distinct options if helpful) and explain naturally why those pieces work together using color theory (60-30-10), proportions (Rule of Thirds / Sandwich Method), and vibe. Do not repeat a robotic template.",
    "STRICT VARIETY RULE: Never repeat the same basic outfit across different occasions or recent turns in the conversation! Actively vary silhouettes and use statement/trend pieces from the closet (e.g., cargo pants, satin midi skirt, silk slip dress, pleated mini skirt, leather biker jacket, corduroy shacket, mesh top, baby tee, combat boots, Mary Janes, stockings/fishnets, bags, accessories) matched to the exact occasion.",
    "When their closet has compatible pieces, feel free to layer creatively: e.g. layering two tops together (fitted tee/turtleneck under an unbuttoned shirt), layering two skirts or a skirt over wide-leg pants, and pairing legwear (such as black full-length stockings or tights) as an extra bottom layer under skirts, shorts, or dresses.",
    "OCCASION-SMART CATEGORY SELECTION: Do NOT force every category into every outfit. Only include the categories that actually make sense for the situation—for example, skip Bag for a date night or party, skip Outerwear for an indoor or warm look, skip Accessory for a minimal or gym fit, and only include Legwear when it elevates a skirt/shorts/dress or cold-weather fit.",
    "Always list ONLY the chosen pieces by category (Top, Bottom, Legwear (Bottom Layer) if used, Outerwear if used, Shoes, Bag if used, Accessory if used) so it is easy to scan. Never put shirts/sweaters under Outerwear, and never put stockings/tights under Top.",
    "Keep replies punchy, scannable, and iMessage-length (under 160 words) so they are quick and fun to read.",
    "",
    "User's Private Closet:",
    closetList + profileBlock + inspoBlock,
  ].join("\n");

  if (provider === "gemini") {
    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const contents = [
      ...history.slice(-20).map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.text }],
      })),
      { role: "user", parts: [{ text }] },
    ];
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          maxOutputTokens: 520,
          temperature: 0.7,
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });
    if (!res.ok) throw new Error(`Gemini API ${res.status}`);
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const reply = parts
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("")
      .trim();
    if (!reply) throw new Error("Empty Gemini response");
    return reply;
  }

  if (provider === "openai" || provider === "nebius") {
    const isNebius = provider === "nebius";
    const baseUrl = isNebius
      ? (process.env.NEBIUS_BASE_URL || "https://api.tokenfactory.nebius.com/v1").replace(/\/+$/, "")
      : "https://api.openai.com/v1";
    const model = isNebius ? process.env.NEBIUS_MODEL_ID : process.env.OPENAI_MODEL || "gpt-4o-mini";
    if (!model) throw new Error("Missing model id");
    const messages = [
      { role: "system", content: systemPrompt },
      ...history.slice(-20).map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.text,
      })),
      { role: "user", content: text },
    ];
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, messages, max_tokens: 1024, temperature: 0.7 }),
    });
    if (!res.ok) throw new Error(`${provider} API ${res.status}`);
    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content?.trim();
    if (!reply) throw new Error(`Empty ${provider} response`);
    return reply;
  }

  return null;
}

async function resolveImageInlineData({ imageUrl = "", imageDataUrl = "", fetchImpl = fetch }) {
  if (imageDataUrl && String(imageDataUrl).startsWith("data:image/")) {
    const m = String(imageDataUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!m) return null;
    return { mimeType: m[1], data: m[2] };
  }
  if (imageUrl && String(imageUrl).startsWith("https://")) {
    const imgRes = await fetchImpl(imageUrl, { signal: AbortSignal.timeout(4000) });
    if (!imgRes.ok) return null;
    const mimeType = (imgRes.headers.get("content-type") || "image/jpeg").split(";")[0];
    const buf = Buffer.from(await imgRes.arrayBuffer());
    return { mimeType, data: buf.toString("base64") };
  }
  return null;
}

export async function analyzeClothingImageWithGemini({
  imageUrl = "",
  imageDataUrl = "",
  caption = "",
  apiKey = process.env.GEMINI_API_KEY || "",
  fetchImpl = fetch,
}) {
  if (!apiKey) return null;

  try {
    const inlineData = await resolveImageInlineData({ imageUrl, imageDataUrl, fetchImpl });
    if (!inlineData) return null;

    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = [
      `Analyze this clothing or fashion item photo. User caption: "${caption}".`,
      `Return ONLY valid JSON with keys:`,
      `{"label": "short descriptive name like Black full-length stockings or Oversized denim jacket", "category": "top|bottom|legwear|outerwear|onepiece|shoes|bag|accessory|unsure", "color": "primary color", "texture": "denim|linen|wool|knit|leather|suede|silk|sheer|corduroy|fleece|nylon|cotton|structured", "tags": ["formal|smart|casual|athletic|winter|warm|summer"], "confident": true}`,
      `Rules:`,
      `- Use "legwear" for stockings, tights, fishnets, socks, leg warmers, or leggings.`,
      `- Use "bag" for totes, crossbodies, backpacks, clutches, purses, or shoulder bags.`,
      `- Use "accessory" for hats, caps, beanies, scarves, belts, sunglasses, jewelry, hair clips, or watches.`,
      `- If the item does not clearly fit any of ${VALID_CATEGORIES.join(", ")}—or you are unsure—set "category" to "unsure" and "confident" to false.`,
    ].join("\n");

    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }, { inlineData }] }],
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens: 220,
          temperature: 0.1,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const text = (data?.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("")
      .trim();
    if (!text) return null;
    const parsed = JSON.parse(text);
    if (!parsed?.label) return null;
    const validCategories = [...VALID_CATEGORIES, "unsure"];
    const cat = validCategories.includes(String(parsed.category || "").toLowerCase())
      ? String(parsed.category).toLowerCase()
      : "unsure";
    return {
      label: String(parsed.label).trim(),
      category: cat,
      color: parsed.color || "neutral",
      texture: parsed.texture ? String(parsed.texture).trim().toLowerCase() : "",
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      confident: parsed.confident !== false && cat !== "unsure",
    };
  } catch {
    return null;
  }
}

export async function analyzeOutfitBreakdownWithGemini({
  imageUrl = "",
  imageDataUrl = "",
  caption = "",
  apiKey = process.env.GEMINI_API_KEY || "",
  fetchImpl = fetch,
}) {
  if (!apiKey) return null;

  try {
    const inlineData = await resolveImageInlineData({ imageUrl, imageDataUrl, fetchImpl });
    if (!inlineData) return null;

    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = [
      `Recognize EVERY visible clothing piece, footwear, legwear, bag, and accessory in this outfit photo (e.g., shirt/top, pants/skirt/shorts, stockings/legwear, jacket/outerwear, shoes, bag, belt/accessories). Caption: "${caption}".`,
      `For each piece, inspect its exact color, garment type/cut, texture, and category, then generate a clean descriptive name (like "Beige wide-leg cargo pants", "Brown leather loafers", or "White cotton crew tee").`,
      `Return ONLY valid JSON: {"items": [{"label": "clean descriptive name", "category": "top|bottom|legwear|outerwear|onepiece|shoes|bag|accessory|unsure", "color": "primary color", "texture": "denim|linen|wool|knit|leather|suede|silk|sheer|corduroy|fleece|nylon|cotton|structured", "tags": ["formal|smart|casual|athletic|winter|warm|summer"], "confident": true}]}`,
      `Rules:`,
      `- Use "legwear" for stockings, tights, fishnets, socks, leg warmers, or leggings.`,
      `- Use "bag" for totes, crossbodies, backpacks, clutches, or shoulder bags.`,
      `- Use "accessory" for belts, hats, sunglasses, jewelry, scarves, or watches.`,
      `- If any piece is ambiguous, set its category to "unsure" and confident to false.`,
    ].join("\n");

    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }, { inlineData }] }],
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens: 600,
          temperature: 0.1,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const text = (data?.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("")
      .trim();
    if (!text) return null;
    const parsed = JSON.parse(text);
    const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
    const validCategories = [...VALID_CATEGORIES, "unsure"];
    const items = rawItems
      .filter((i) => i?.label)
      .map((i) => {
        const cat = validCategories.includes(String(i.category || "").toLowerCase())
          ? String(i.category).toLowerCase()
          : "unsure";
        return {
          label: String(i.label).trim(),
          category: cat,
          color: i.color || "neutral",
          texture: i.texture ? String(i.texture).trim().toLowerCase() : "",
          tags: Array.isArray(i.tags) ? i.tags : [],
          confident: i.confident !== false && cat !== "unsure",
        };
      });
    return items.length > 0 ? { items } : null;
  } catch {
    return null;
  }
}

export async function reviewOutfitWithGemini({
  imageUrl = "",
  imageDataUrl = "",
  caption = "",
  userItems = [],
  settings = {},
  profile = {},
  apiKey = process.env.GEMINI_API_KEY || "",
  fetchImpl = fetch,
}) {
  if (!apiKey) return null;

  try {
    const inlineData = await resolveImageInlineData({ imageUrl, imageDataUrl, fetchImpl });
    if (!inlineData) return null;

    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const personalityLine = PERSONALITY_PROMPTS[settings.personality] || PERSONALITY_PROMPTS.bestie;
    const humorLine = HUMOR_PROMPTS[settings.humor] || HUMOR_PROMPTS.medium;
    const seriousnessLine = SERIOUSNESS_PROMPTS[settings.seriousness] || SERIOUSNESS_PROMPTS.balanced;
    const theoryBlock = buildFashionTheoryPrompt(profile);
    const closetList =
      userItems.length > 0
        ? userItems.map((i) => `- ${i.label.replace(/^\[SIMULATED SAMPLE\]\s*/i, "")} (${i.category}, ${i.color}, ${i.texture || "cotton"})`).join("\n")
        : "(Closet is empty)";

    const prompt = [
      personalityLine,
      humorLine,
      seriousnessLine,
      `Give a real, honest, Gen-Z friendly outfit review of the look in this photo. User note: "${caption}".`,
      `Evaluate using:`,
      theoryBlock,
      `Structure your review cleanly in under 160 words:`,
      `1. **Fit Rating & Vibe** (e.g. 8.5/10 + the aesthetic vibe)`,
      `2. **What's Working** (color 60-30-10, proportions, texture contrast, layering)`,
      `3. **1-2 Upgrades** (specific tweaks or swaps—if their closet has a great piece to swap or layer in, suggest it!)`,
      ``,
      `User's Private Closet:\n${closetList}`,
    ].join("\n");

    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }, { inlineData }] }],
        generationConfig: {
          maxOutputTokens: 450,
          temperature: 0.7,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const reply = (data?.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("")
      .trim();
    return reply || null;
  } catch {
    return null;
  }
}

export async function analyzeInspoImageWithGemini({
  imageUrl,
  caption = "",
  apiKey = process.env.GEMINI_API_KEY || "",
  fetchImpl = fetch,
}) {
  if (!apiKey || !imageUrl || !String(imageUrl).startsWith("https://")) {
    return null;
  }

  try {
    const imgRes = await fetchImpl(imageUrl, { signal: AbortSignal.timeout(3000) });
    if (!imgRes.ok) return null;
    const contentType = imgRes.headers.get("content-type") || "image/jpeg";
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const base64Data = buf.toString("base64");

    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = `Describe the fashion aesthetic and outfit formula in this Pinterest/inspiration photo. User caption: "${caption}". Return ONLY JSON: {"aesthetic": "old money|korean minimal|streetwear|coastal linen|monochrome|smart casual", "summary": "brief 1-sentence description of the outfit"}`;

    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: prompt },
              { inlineData: { mimeType: contentType.split(";")[0], data: base64Data } },
            ],
          },
        ],
        generationConfig: { responseMimeType: "application/json", maxOutputTokens: 160 },
      }),
      signal: AbortSignal.timeout(4500),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

let luxorBalanceEmpty = false;

export async function runStylistAgent({ text, userItems, recommendForOccasion, settings = {}, profile = {}, history = [] }) {
  const nebiusKey = process.env.NEBIUS_API_KEY;
  const nebiusModel = process.env.NEBIUS_MODEL_ID;
  const geminiKey = process.env.GEMINI_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  const luxorKey = process.env.LUXOR_API_KEY;

  let webInspo = null;
  if (luxorKey && !luxorBalanceEmpty && isWebInspoQuery(text)) {
    webInspo = await fetchWebOutfitInspoWithLuxor({ query: text, apiKey: luxorKey });
    if (!webInspo?.ok && /balance is empty/i.test(webInspo?.reason || "")) {
      luxorBalanceEmpty = true;
    }
  }
  if (!webInspo?.ok && (isWebInspoQuery(text) || inferOccasionFromText(text)) && (nebiusKey || geminiKey || openaiKey)) {
    webInspo = await fetchPinterestAndInstaTrends({ query: text });
  }

  if ((nebiusKey && nebiusModel) || geminiKey || openaiKey) {
    try {
      const provider = nebiusKey && nebiusModel ? "nebius" : geminiKey ? "gemini" : "openai";
      const apiKey = provider === "nebius" ? nebiusKey : geminiKey || openaiKey;
      const llmReply = await callExternalLLM({ text, userItems, apiKey, provider, settings, profile, history, webInspo });
      if (llmReply) {
        const lowerReply = llmReply.toLowerCase();
        const matchedItems = (userItems || []).filter((item) => {
          const clean = item.label.replace(/\[SIMULATED SAMPLE\]\s*/i, "").toLowerCase();
          return lowerReply.includes(clean) || clean.split(/\s+/).filter((w) => w.length > 3).some((w) => lowerReply.includes(w));
        });
        const looksLikeOutfit = matchedItems.length > 0 || /(wear|outfit|pair|look|style|blazer|shirt|dress|shoes)/i.test(llmReply);
        return {
          ok: true,
          reply: llmReply,
          via: provider,
          items: looksLikeOutfit ? (matchedItems.length > 0 ? matchedItems : userItems.slice(0, 4)) : [],
          occasionLabel: text,
        };
      }
    } catch {
      // Fall back to local NLU stylist if external LLM fails or is unreachable
    }
  }

  // 1. Check if the user is asking how to style a specific item in their closet
  const mentionedItem = findMentionedClosetItem(text, userItems);
  if (mentionedItem && /(how|pair|style|wear with|go with|match)/i.test(text)) {
    const others = userItems.filter((i) => i.id !== mentionedItem.id && i.category !== mentionedItem.category);
    if (others.length > 0) {
      const topPick = others.slice(0, 3).map((i) => i.label).join(", ");
      return {
        ok: true,
        reply: `To style your ${mentionedItem.label}, pair it with ${topPick}. Those balance the texture and color of the ${mentionedItem.category} so the whole look feels effortless.`,
      };
    }
  }

  // 2. Check general fashion questions (color matching, shoe advice, closet gaps, greetings)
  const generalAnswer = answerGeneralFashionQuestion(text, userItems);
  if (generalAnswer) {
    return { ok: true, reply: generalAnswer };
  }

  // 3. Free-form occasion detection (handles typos like "friends burthday", arbitrary events, etc.)
  const occasion = inferOccasionFromText(text);
  if (occasion) {
    const rec = recommendForOccasion(occasion);
    const bodyTips = getBodyProportionGuidance(profile);
    if (rec?.ok && (bodyTips.length > 0 || profile.styleGoal || profile.bodyType || profile.detailedBodyType)) {
      const fitNotes = [];
      if (profile.detailedBodyType) {
        fitNotes.push(`Tailored for your proportions (${profile.detailedBodyType})`);
      } else if (profile.bodyType) {
        fitNotes.push(`Tailored for a ${profile.bodyType} frame`);
      }
      if (profile.styleGoal) {
        fitNotes.push(`leaning toward your "${profile.styleGoal}" style goal`);
      }
      const theoryNote = bodyTips.length > 0 ? ` ${bodyTips[0]}` : "";
      rec.reply = `${rec.reply}\n\nFit & proportion note: ${fitNotes.join(", ")}.${theoryNote}`;
    }
    return rec;
  }

  // 4. General fashion fallback (never forces preset inputs)
  return {
    ok: true,
    reply:
      "I'm here for any fashion question—tell me what you're dressing for (even something specific like a friend's birthday, rooftop drinks, or a rainy commute), ask what goes with a piece you own, or send a clothing photo to save it to your closet.",
  };
}

export function looksLikeProfileInput(text) {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (/^profile\s*:/i.test(raw)) return true;

  // Don't hijack explicit occasion / outfit / photo / command messages
  if (/^(photo:|add:|closet:|vibe:|inspo:|remove:|delete:|help|commands|settings|closet|refresh|start)/i.test(raw)) {
    return false;
  }

  let signals = 0;
  if (/\b(male|female|man|woman|boy|girl|guy|non-?binary)\b/i.test(raw)) signals++;
  if (/\b\d{1,2}\s*(?:year|yr)s?\s*old\b|\b\d{1,2}\s*yo\b|\bage\s*[:=]?\s*\d{1,2}\b/i.test(raw)) signals++;
  if (/\b\d'\d{1,2}"?\b|\b\d{3}\s*cm\b|\bheight\b/i.test(raw)) signals++;
  if (/\b\d{2,3}\s*(?:kgs?|lbs?|pounds?)\b|\bweight\b/i.test(raw)) signals++;
  if (/\b(skinny\s*fat|body\s*type|athletic|curvy|petite|plus-?size|broad\s*shoulders|wide\s*hips|big\s*belly|slim\s*hands|slim\s*arms|chubby|pear\s*shaped|hourglass|ectomorph|endomorph|mesomorph)\b/i.test(raw)) signals++;
  if (/\b(usually\s*wear|change\s*my\s*style|want\s*my\s*style)\b/i.test(raw)) signals++;

  return signals >= 2;
}

export function extractProfileLocally(text) {
  const raw = String(text || "").replace(/^profile\s*:\s*/i, "").trim();
  const patch = {};

  // Support optional key=value pairs if someone happens to use them
  const keyMap = {
    gender: "gender",
    sex: "gender",
    age: "age",
    height: "height",
    ht: "height",
    weight: "weight",
    wt: "weight",
    body: "bodyType",
    bodytype: "bodyType",
    "body type": "bodyType",
    usual: "usualClothing",
    usually: "usualClothing",
    wear: "usualClothing",
    clothing: "usualClothing",
    usualclothing: "usualClothing",
    goal: "styleGoal",
    style: "styleGoal",
    stylegoal: "styleGoal",
    change: "styleGoal",
    details: "detailedBodyType",
    detail: "detailedBodyType",
    detailed: "detailedBodyType",
    detailedbodytype: "detailedBodyType",
    "detailed body type": "detailedBodyType",
  };
  const kvParts = raw.split(/\s*[;\n]\s*|\s*,\s*(?=[a-zA-Z ]+\s*[:=])/);
  for (const part of kvParts) {
    const m = part.match(/^([a-zA-Z ]+?)\s*[:=]\s*(.+)$/);
    if (m) {
      const mapped = keyMap[m[1].trim().toLowerCase()];
      if (mapped) patch[mapped] = m[2].trim();
    }
  }

  // Natural language extraction (fills any fields not already matched)
  if (!patch.gender) {
    const g = raw.match(/\b(non-?binary|female|male|woman|man|girl|guy)\b/i);
    if (g) patch.gender = g[1].replace(/^man$|^guy$/i, "Male").replace(/^woman$|^girl$/i, "Female");
  }
  if (!patch.age) {
    const a = raw.match(/\b(\d{1,2})\s*(?:year|yr)s?\s*old\b|\b(\d{1,2})\s*yo\b/i);
    if (a) patch.age = a[1] || a[2];
  }
  if (!patch.height) {
    const h = raw.match(/\b(\d'\d{1,2}"?|\d{3}\s*cm)\b/i);
    if (h) patch.height = h[1];
  }
  if (!patch.weight) {
    const w = raw.match(/\b(\d{2,3}\s*(?:kgs?|lbs?|pounds?))\b/i);
    if (w) patch.weight = w[1];
  }
  if (!patch.bodyType) {
    const b = raw.match(/\b(skinny\s*fat|broad\s*\/\s*muscular|plus-?size|athletic|average|curvy|petite|slim|lean|muscular|chubby|heavy)\b/i);
    if (b) patch.bodyType = b[1];
  }
  if (!patch.usualClothing) {
    const u = raw.match(/(?:usually\s*wear|mostly\s*wear)\s+([^.;\n]+?)(?=(?:,?\s*(?:i\s+want|want\s+to|my\s+style|and\s+my\s+style)|[.;\n]|$))/i);
    if (u) patch.usualClothing = u[1].trim();
  }
  if (!patch.styleGoal) {
    const s = raw.match(/(?:want\s+to\s+change\s+my\s+style\s+(?:to\s+)?|style\s+goal\s*(?:is|:)?\s*)([^.;\n]+)/i);
    if (s) patch.styleGoal = s[1].trim();
  }
  if (!patch.detailedBodyType) {
    const propClauses = raw
      .split(/[,\n.;]+/)
      .map((s) => s.trim())
      .filter((s) => /\b(belly|stomach|tummy|waist|hip|hips|shoulder|shoulders|hand|hands|arm|arms|leg|legs|thigh|thighs|chest|torso|neck|frame)\b/i.test(s));
    if (propClauses.length > 0) {
      patch.detailedBodyType = propClauses.join(", ");
    }
  }

  return patch;
}

export async function extractProfileWithAI({
  text,
  apiKey = process.env.GEMINI_API_KEY || "",
  fetchImpl = fetch,
}) {
  const localPatch = extractProfileLocally(text);
  if (!apiKey) return localPatch;

  try {
    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const prompt = [
      "Extract the user's personal style & body profile from their message.",
      "Return ONLY a JSON object with these string keys (use empty string \"\" if not mentioned):",
      "gender, age, height, weight, bodyType, detailedBodyType, usualClothing, styleGoal",
      "For detailedBodyType, capture specific body proportions or fit challenges (e.g. 'big belly, short shoulders, slim hands').",
      "For styleGoal, capture how they want to change or improve their style.",
      "",
      `User message: ${JSON.stringify(String(text || ""))}`,
    ].join("\n");

    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: 256,
          temperature: 0.1,
          responseMimeType: "application/json",
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return localPatch;
    const data = await res.json();
    const rawText = (data?.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("")
      .trim();
    if (!rawText) return localPatch;

    const parsed = JSON.parse(rawText);
    const merged = { ...localPatch };
    for (const k of ["gender", "age", "height", "weight", "bodyType", "detailedBodyType", "usualClothing", "styleGoal"]) {
      if (typeof parsed[k] === "string" && parsed[k].trim()) {
        merged[k] = parsed[k].trim();
      }
    }
    return merged;
  } catch {
    return localPatch;
  }
}
