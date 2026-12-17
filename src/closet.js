import {
  analyzeClothingImageWithGemini,
  analyzeInspoImageWithGemini,
  analyzeOutfitBreakdownWithGemini,
  extractProfileWithAI,
  looksLikeProfileInput,
  reviewOutfitWithGemini,
  runStylistAgent,
} from "./stylist.js";
import { AESTHETIC_PLAYBOOK, detectAestheticVibe, recreateAestheticFromCloset } from "./inspo.js";
import { CATEGORY_LABELS, filterClosetForProfile, getBodyProportionGuidance } from "./fashion-theory.js";

/**
 * Fashionista private closet store & occasion-based outfit recommender.
 * Each user (keyed by hashed_person_id or isolated chatId) only ever sees their own clothes.
 */

const CATEGORY_KEYWORDS = {
  legwear: [
    "stocking", "stockings", "tights", "pantyhose", "fishnet", "fishnets",
    "leg warmer", "leg warmers", "knee-high", "thigh-high", "socks", "hosiery",
    "thermal long johns", "leggings", "jeggings",
  ],
  bag: [
    "tote", "satchel", "shoulder bag", "hobo bag", "bucket bag", "box bag",
    "crossbody", "messenger bag", "camera bag", "clutch", "wristlet", "minaudiere",
    "backpack", "duffel", "weekender", "briefcase", "fanny pack", "belt bag",
    "waist pack", "purse", "handbag", "bag",
  ],
  outerwear: [
    "jacket", "blazer", "coat", "trench", "overcoat", "topcoat", "pea coat",
    "duffle coat", "parka", "shearling", "puffer", "bomber", "biker", "windbreaker",
    "field jacket", "harrington", "coach jacket", "cardigan", "overshirt", "shacket",
    "flannel", "cape", "poncho", "shrug", "bolero", "gilet", "tuxedo jacket",
  ],
  bottom: [
    "jeans", "chinos", "khakis", "trousers", "pants", "slacks", "cargo",
    "utility pants", "parachute pants", "palazzo", "gauchos", "culottes",
    "sweatpants", "track pants", "skirt", "skort", "shorts", "bermuda",
    "jorts", "biker shorts", "boardshorts",
  ],
  onepiece: [
    "dress", "jumpsuit", "romper", "overalls", "dungarees", "suit", "saree", "co-ord",
  ],
  shoes: [
    "sneakers", "trainers", "loafers", "ballet flats", "slip-ons", "oxfords",
    "brogues", "espadrilles", "boots", "heels", "pumps", "stilettos",
    "kitten heels", "slingbacks", "wedges", "mules", "clogs", "sandals",
    "slides", "flip-flops", "mary janes", "shoes",
  ],
  top: [
    "shirt", "tee", "t-shirt", "baby tee", "crop top", "tank", "camisole",
    "cami", "corset", "bustier", "peplum", "bodysuit", "blouse", "popover",
    "tunic", "polo", "rugby", "sweater", "pullover", "turtleneck", "mock neck",
    "hoodie", "sweatshirt", "mesh top", "tube top", "halter", "wrap top",
    "sweater vest", "vest", "kurta", "top",
  ],
  accessory: [
    "baseball cap", "dad hat", "beanie", "bucket hat", "fedora", "beret",
    "panama hat", "flat cap", "visor", "balaclava", "hat", "cap",
    "scarf", "snood", "necktie", "bow tie", "cravat", "pocket square", "shawl",
    "earmuffs", "mittens", "gloves", "belt", "suspenders", "braces",
    "necklace", "choker", "earrings", "hoops", "rings", "bracelet", "cuff",
    "brooch", "anklet", "sunglasses", "shades", "glasses", "headband",
    "claw clip", "scrunchie", "ribbon", "bow", "watch", "wallet", "tie",
  ],
};

const OCCASION_RULES = {
  wedding: {
    tags: ["formal", "smart"],
    label: "wedding",
    fallbackTip: "text a photo of a blazer, dress, or formal shoes to unlock wedding outfits",
  },
  date: {
    tags: ["smart", "casual", "evening"],
    label: "date night",
    fallbackTip: "text a photo of a nice top, dress, or jacket to build your date-night look",
  },
  office: {
    tags: ["formal", "smart", "work"],
    label: "office / meeting",
    fallbackTip: "text a photo of a button-down shirt, blazer, or trousers",
  },
  casual: {
    tags: ["casual", "everyday"],
    label: "casual hangout",
    fallbackTip: "text a photo of a t-shirt, jeans, or sneakers",
  },
  gym: {
    tags: ["athletic", "sport"],
    label: "gym / workout",
    fallbackTip: "text a photo of athletic wear or running shoes",
  },
  ski: {
    tags: ["winter", "snow", "thermal"],
    label: "ski trip",
    fallbackTip: "text a photo of a winter parka, thermal top, or snow boots",
  },
};

const COLOR_KEYWORDS = [
  "black", "white", "ivory", "cream", "beige", "tan", "camel", "brown",
  "navy", "blue", "indigo", "denim", "grey", "gray", "charcoal", "olive",
  "green", "emerald", "burgundy", "maroon", "red", "pink", "coral",
  "yellow", "mustard", "purple", "lavender", "orange", "gold", "silver",
];

const NEUTRAL_COLORS = new Set([
  "black", "white", "ivory", "cream", "beige", "tan", "camel", "brown",
  "navy", "grey", "gray", "charcoal", "denim", "olive", "indigo",
]);

function inferColor(description) {
  const lower = description.toLowerCase();
  for (const color of COLOR_KEYWORDS) {
    if (new RegExp(`\\b${color}\\b`, "i").test(lower)) return color;
  }
  return "neutral";
}

const TEXTURE_KEYWORDS = [
  ["denim", /\b(denim|jeans|jorts|chambray)\b/i],
  ["linen", /\b(linen|gauze)\b/i],
  ["wool", /\b(wool|cashmere|tweed|flannel|boucle|merino)\b/i],
  ["knit", /\b(knit|ribbed|crochet|cable|sweater|cardigan|mesh)\b/i],
  ["leather", /\b(leather|faux leather|pleather|patent)\b/i],
  ["suede", /\b(suede|nubuck)\b/i],
  ["silk", /\b(silk|satin|velvet|velour|chiffon|lace|tulle)\b/i],
  ["sheer", /\b(sheer|stockings?|tights|fishnets?|pantyhose|mesh)\b/i],
  ["corduroy", /\b(corduroy|velveteen)\b/i],
  ["fleece", /\b(fleece|sherpa|hoodie|sweatshirt|sweatpants)\b/i],
  ["nylon", /\b(nylon|puffer|windbreaker|parachute|track)\b/i],
  ["cotton", /\b(cotton|poplin|oxford|tee|t-shirt|chino|chinos|canvas|twill)\b/i],
];

function inferTexture(description, category = "top") {
  const lower = description.toLowerCase();
  for (const [texture, regex] of TEXTURE_KEYWORDS) {
    if (regex.test(lower)) return texture;
  }
  if (category === "outerwear") return "structured";
  if (category === "legwear") return "sheer";
  if (category === "shoes" || category === "bag") return "leather";
  if (category === "accessory") return "smooth";
  return "cotton";
}

function inferCategory(description) {
  const lower = description.toLowerCase();
  // Priority order prevents compound words (e.g. "overshirt", "sweater vest", "belt bag", "stockings") from misclassifying
  for (const cat of ["legwear", "bag", "outerwear", "shoes", "onepiece", "bottom", "accessory", "top"]) {
    if (CATEGORY_KEYWORDS[cat].some((w) => lower.includes(w))) return cat;
  }
  return "top";
}

function inferTags(description, category) {
  const lower = description.toLowerCase();
  const tags = new Set();
  if (/(blazer|suit|oxford|heels|silk|dress|trousers|slacks|kurta|tailored|loafers)/.test(lower)) tags.add("formal");
  if (/(blazer|chinos|loafers|linen|oxford|cardigan|shirt|blouse|boots|jeans|sweater|turtleneck)/.test(lower)) tags.add("smart");
  if (/(tee|t-shirt|jeans|sneakers|hoodie|shorts|denim|casual|linen|polo)/.test(lower)) tags.add("casual");
  if (/(gym|running|athletic|jogger|leggings|sport)/.test(lower)) tags.add("athletic");
  if (/(parka|wool|coat|thermal|puffer|snow|warm|sweater|turtleneck)/.test(lower)) tags.add("winter");
  if (/(jacket|coat|sweater|cardigan|hoodie|blazer)/.test(lower)) tags.add("warm");
  if (/(linen|shorts|tee|t-shirt|sandals|tank|summer|lightweight)/.test(lower)) tags.add("summer");
  if (tags.size === 0) {
    tags.add(category === "outerwear" ? "smart" : "casual");
  }
  return [...tags];
}

function detectOccasion(text) {
  const lower = text.toLowerCase();
  if (/(wedding|reception|gala)/.test(lower)) return OCCASION_RULES.wedding;
  if (/(date|dinner|anniversary|party|night out)/.test(lower)) return OCCASION_RULES.date;
  if (/(office|work|meeting|interview|presentation)/.test(lower)) return OCCASION_RULES.office;
  if (/(gym|workout|run|fitness)/.test(lower)) return OCCASION_RULES.gym;
  if (/(ski|snow|mountain|blizzard)/.test(lower)) return OCCASION_RULES.ski;
  if (/(coffee|casual|brunch|weekend|errand|hangout)/.test(lower)) return OCCASION_RULES.casual;
  return null;
}

function cleanDisplayLabel(label) {
  return String(label || "").replace(/^\[SIMULATED SAMPLE\]\s*/i, "").trim();
}

function formatItemList(items) {
  const labels = items.map((i) => cleanDisplayLabel(i.label));
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

function formatOutfitBreakdown(items) {
  return items
    .map((item) => `${CATEGORY_LABELS[item.category] || "Item"}: ${cleanDisplayLabel(item.label)}`)
    .join("\n");
}

function explainOutfit(items, occasionRule, { warmer = false, optionIndex = 0 } = {}) {
  const hasOuterwear = items.some((i) => i.category === "outerwear");
  const hasOnePiece = items.some((i) => i.category === "onepiece");
  const labelsLower = items.map((i) => i.label.toLowerCase()).join(" ");
  const hasSneakers = /sneaker/.test(labelsLower);
  const hasLoafersOrBoots = /(loafer|boot|oxford|heel)/.test(labelsLower);
  const hasSweater = /(sweater|cardigan|hoodie|turtleneck)/.test(labelsLower);

  const reasons = [];

  if (warmer && hasOuterwear) {
    reasons.push("Adding that extra layer keeps you warm without losing the vibe");
  } else if (occasionRule.label === "date night") {
    if (hasOnePiece) {
      reasons.push("It's effortless and flattering—you look put-together without trying too hard");
    } else if (hasOuterwear) {
      reasons.push("The outer layer sharpens everything up so it feels intentional for evening");
    } else if (hasSweater) {
      reasons.push("It feels cozy and approachable while still looking sharp across the table");
    } else {
      reasons.push("Clean, relaxed, and easy to wear from dinner straight to drinks");
    }
  } else if (occasionRule.label === "office / meeting") {
    if (hasOuterwear) {
      reasons.push("It reads polished and confident without feeling stiff");
    } else {
      reasons.push("Neat, comfortable for a full workday, and camera-ready if you have calls");
    }
  } else if (occasionRule.label === "wedding") {
    reasons.push("It hits the right dressed-up note for a celebration while staying comfortable for hours");
  } else if (occasionRule.label === "casual hangout") {
    reasons.push("Easygoing and comfortable, so you look pulled together without feeling overdressed");
  } else if (occasionRule.label === "gym / workout") {
    reasons.push("Breathable and practical so nothing gets in the way of moving");
  } else if (occasionRule.label === "ski trip") {
    reasons.push("Built to trap heat and handle cold weather comfortably");
  } else {
    reasons.push("The pieces balance each other nicely for what you've got planned");
  }

  if (hasSneakers && optionIndex > 0) {
    reasons.push("and the sneakers keep the whole look a bit more laid-back");
  } else if (hasLoafersOrBoots && optionIndex > 0) {
    reasons.push("and the footwear dresses it up a notch");
  } else if (!hasOuterwear && optionIndex > 0) {
    reasons.push("and skipping the extra layer gives you a lighter, simpler option");
  }

  const combined = reasons.length > 1 ? `${reasons[0]}, ${reasons[1]}.` : `${reasons[0]}.`;
  return combined;
}

const TEST_WARDROBE_50 = [
  // Tops (10)
  "[SIMULATED SAMPLE] White linen button-down shirt",
  "[SIMULATED SAMPLE] Light blue oxford shirt",
  "[SIMULATED SAMPLE] Black fitted baby tee",
  "[SIMULATED SAMPLE] Charcoal knit crewneck sweater",
  "[SIMULATED SAMPLE] Cream ribbed turtleneck",
  "[SIMULATED SAMPLE] Sheer black mesh long-sleeve top",
  "[SIMULATED SAMPLE] Vintage graphic oversized tee",
  "[SIMULATED SAMPLE] Ivory silk camisole",
  "[SIMULATED SAMPLE] Olive fitted corset top",
  "[SIMULATED SAMPLE] Grey fleece zip hoodie",
  "[SIMULATED SAMPLE] Charcoal boxy camp-collar shirt",
  "[SIMULATED SAMPLE] Cream waffle-knit henley",
  "[SIMULATED SAMPLE] Black heavyweight boxy tee",
  // Bottoms (11)
  "[SIMULATED SAMPLE] Dark olive chinos",
  "[SIMULATED SAMPLE] Dark indigo wide-leg jeans",
  "[SIMULATED SAMPLE] Stone straight-leg carpenter pants",
  "[SIMULATED SAMPLE] Charcoal pleated trousers",
  "[SIMULATED SAMPLE] Beige patchwork cargo pants",
  "[SIMULATED SAMPLE] Vintage blue denim jorts",
  "[SIMULATED SAMPLE] Black pleated mini skirt",
  "[SIMULATED SAMPLE] Cream satin midi skirt",
  "[SIMULATED SAMPLE] Plaid wool mini skirt",
  "[SIMULATED SAMPLE] Grey parachute track pants",
  // Legwear (5)
  "[SIMULATED SAMPLE] Black full-length sheer stockings",
  "[SIMULATED SAMPLE] Sheer black fishnet tights",
  "[SIMULATED SAMPLE] Cream ribbed leg warmers",
  "[SIMULATED SAMPLE] White lace-trim knee-high socks",
  "[SIMULATED SAMPLE] Black opaque thermal tights",
  "[SIMULATED SAMPLE] Black ribbed crew socks",
  // Outerwear (7)
  "[SIMULATED SAMPLE] Navy tailored wool blazer",
  "[SIMULATED SAMPLE] Black leather biker jacket",
  "[SIMULATED SAMPLE] Beige belted trench coat",
  "[SIMULATED SAMPLE] Oversized brown corduroy shacket",
  "[SIMULATED SAMPLE] Vintage washed denim jacket",
  "[SIMULATED SAMPLE] Charcoal wool overcoat",
  "[SIMULATED SAMPLE] Olive nylon bomber jacket",
  "[SIMULATED SAMPLE] Sage linen overshirt",
  "[SIMULATED SAMPLE] Tan suede bomber jacket",
  // One-pieces (4)
  "[SIMULATED SAMPLE] Black silk slip dress",
  "[SIMULATED SAMPLE] Navy tailored jumpsuit",
  "[SIMULATED SAMPLE] Cream linen wrap dress",
  "[SIMULATED SAMPLE] Charcoal tailored two-piece suit",
  // Shoes (7)
  "[SIMULATED SAMPLE] White leather sneakers",
  "[SIMULATED SAMPLE] Brown suede loafers",
  "[SIMULATED SAMPLE] Black chunky combat boots",
  "[SIMULATED SAMPLE] Black leather Mary Janes",
  "[SIMULATED SAMPLE] Silver leather ballet flats",
  "[SIMULATED SAMPLE] Beige suede Chelsea boots",
  "[SIMULATED SAMPLE] Black leather derby shoes",
  "[SIMULATED SAMPLE] Black kitten heels",
  // Bags (4)
  "[SIMULATED SAMPLE] Black leather crossbody bag",
  "[SIMULATED SAMPLE] Tan canvas tote bag",
  "[SIMULATED SAMPLE] Silver metallic shoulder bag",
  "[SIMULATED SAMPLE] Brown suede hobo bag",
  // Accessories (5)
  "[SIMULATED SAMPLE] Black leather belt with silver buckle",
  "[SIMULATED SAMPLE] Silver metal layered necklace",
  "[SIMULATED SAMPLE] Tortoiseshell rectangular sunglasses",
  "[SIMULATED SAMPLE] Charcoal wool beanie",
  "[SIMULATED SAMPLE] Pearl claw clip",
];

export class ClosetStore {
  constructor() {
    // Map<userId, { started: boolean, items: Array, lastOccasion: object|null, offset: number }>
    this.users = new Map();
  }

  getOrCreateUser(userId) {
    if (!this.users.has(userId)) {
      this.users.set(userId, {
        started: false,
        items: [],
        lastOccasion: null,
        offset: 0,
        history: [],
        pendingCategoryItem: null,
        pendingOutfitPhoto: null,
        lastPhoto: null,
        recentItemIds: [],
        testClosetEnabled: false,
        settings: {
          humor: "medium",
          seriousness: "balanced",
          personality: "bestie",
        },
        profile: {
          gender: "",
          age: "",
          usualClothing: "",
          styleGoal: "",
          height: "",
          weight: "",
          bodyType: "",
          detailedBodyType: "",
        },
      });
    }
    return this.users.get(userId);
  }

  getProfile(userId) {
    return { ...this.getOrCreateUser(userId).profile };
  }

  updateProfile(userId, partial = {}) {
    const user = this.getOrCreateUser(userId);
    const fields = [
      "gender",
      "age",
      "usualClothing",
      "styleGoal",
      "height",
      "weight",
      "bodyType",
      "detailedBodyType",
    ];
    for (const field of fields) {
      if (partial[field] !== undefined && partial[field] !== null) {
        user.profile[field] = String(partial[field]).trim().slice(0, 240);
      }
    }
    return { ...user.profile };
  }

  getSettings(userId) {
    return { ...this.getOrCreateUser(userId).settings };
  }

  updateSettings(userId, partial = {}) {
    const user = this.getOrCreateUser(userId);
    const validHumor = ["low", "medium", "high"];
    const validSerious = ["chill", "balanced", "strict"];
    const validPersonalities = ["bestie", "editor", "minimalist", "hype"];
    if (validHumor.includes(partial.humor)) user.settings.humor = partial.humor;
    if (validSerious.includes(partial.seriousness)) user.settings.seriousness = partial.seriousness;
    if (validPersonalities.includes(partial.personality)) user.settings.personality = partial.personality;
    return { ...user.settings };
  }

  hasStarted(userId) {
    return Boolean(this.users.get(userId)?.started);
  }

  seedSampleCloset(userId) {
    const user = this.getOrCreateUser(userId);
    if (user.items.some((i) => i.isSample)) return;
    const samples = [
      "[SIMULATED SAMPLE] White linen button-down shirt",
      "[SIMULATED SAMPLE] Light blue oxford shirt",
      "[SIMULATED SAMPLE] Navy tailored blazer",
      "[SIMULATED SAMPLE] Dark olive chinos",
      "[SIMULATED SAMPLE] Dark indigo tailored jeans",
      "[SIMULATED SAMPLE] White leather sneakers",
      "[SIMULATED SAMPLE] Brown suede loafers",
      "[SIMULATED SAMPLE] Charcoal crewneck sweater",
    ];
    for (const desc of samples) {
      this.addItem(userId, desc, 0, { isSample: true });
    }
  }

  getTestClosetEnabled(userId) {
    return Boolean(this.getOrCreateUser(userId).testClosetEnabled);
  }

  setTestClosetEnabled(userId, enabled) {
    const user = this.getOrCreateUser(userId);
    user.testClosetEnabled = Boolean(enabled);
    if (user.testClosetEnabled) {
      const existingLabels = new Set(user.items.map((i) => i.label));
      for (const desc of TEST_WARDROBE_50) {
        if (!existingLabels.has(desc)) {
          this.addItem(userId, desc, 0, { isSample: true });
        }
      }
    } else {
      user.items = user.items.filter((i) => !i.isSample);
    }
    return {
      enabled: user.testClosetEnabled,
      itemCount: user.items.length,
    };
  }

  addItem(userId, rawDescription, attachmentCount = 0, overrides = {}) {
    const user = this.getOrCreateUser(userId);
    const cleanDesc = rawDescription
      .replace(/^(photo:|add:|closet:)\s*/i, "")
      .trim();
    const label = overrides.label || cleanDesc || `Clothing photo #${user.items.length + 1}`;
    const category = overrides.category || inferCategory(label);
    const color = overrides.color || inferColor(label);
    const texture = overrides.texture || inferTexture(label, category);
    const tags = overrides.tags?.length ? overrides.tags : inferTags(label, category);
    const item = {
      id: `item_${user.items.length + 1}`,
      label,
      category,
      color,
      texture,
      tags,
      isSample: Boolean(overrides.isSample),
      hasPhoto: attachmentCount > 0 || /^photo:/i.test(rawDescription),
    };
    user.items.push(item);
    return item;
  }

  removeItem(userId, query) {
    const user = this.getOrCreateUser(userId);
    const q = String(query || "").toLowerCase().trim();
    if (!q) return null;
    const idx = user.items.findIndex((i) => i.label.toLowerCase().includes(q));
    if (idx === -1) return null;
    const [removed] = user.items.splice(idx, 1);
    return removed;
  }

  recommendOutfit(userId, occasionRule, { warmer = false, cooler = false, dressier = false, swap = false } = {}) {
    const user = this.getOrCreateUser(userId);
    if (user.items.length === 0) {
      return {
        ok: false,
        reply: `Your private closet is empty. Text a photo (or type "photo: navy blazer") to add your first item, then ask for a ${occasionRule.label} outfit.`,
      };
    }

    const profileItems = filterClosetForProfile(user.items, user.profile);
    const matchesOccasion = (item) =>
      item.tags.some((t) => occasionRule.tags.includes(t));

    const matchingItems = profileItems.filter(matchesOccasion);
    if (matchingItems.length === 0) {
      return {
        ok: false,
        reply: `I checked your ${user.items.length} saved item(s), and none fit a ${occasionRule.label}. To avoid guessing clothes you do not own, ${occasionRule.fallbackTip}.`,
      };
    }

    if (swap) user.offset += 1;

    const occasionSeed = String(occasionRule.label || "")
      .split("")
      .reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
    const baseOffset = user.offset + occasionSeed;
    const recentSet = new Set(user.recentItemIds || []);

    const buildCombo = (offset, { includeOuterwear = true, allowOnePiece = true } = {}) => {
      const usedIds = new Set();
      const pickedColors = [];
      const pickedTextures = [];

      const scoreCandidate = (item, preferWarm, preferDressy) => {
        let score = 0;
        if (recentSet.has(item.id)) score -= 8;
        if (preferWarm && (item.tags.includes("warm") || item.tags.includes("winter"))) score += 4;
        if (preferDressy && (item.tags.includes("formal") || item.tags.includes("smart"))) score += 4;
        if (cooler && item.tags.includes("summer")) score += 4;
        // Occasion flavor bonus so party/date/casual/office pull distinct pieces
        if (/birthd|party|concert|club|night/i.test(occasionRule.label) && /(mesh|corset|cargo|mini|leather|combat|mary janes|silver|baby tee)/i.test(item.label)) {
          score += 3;
        } else if (/date|dinner/i.test(occasionRule.label) && /(silk|satin|slip|leather|blazer|loafers|kitten|midi|turtleneck)/i.test(item.label)) {
          score += 3;
        } else if (/office|work|meeting/i.test(occasionRule.label) && /(blazer|trousers|oxford|chinos|turtleneck|loafers|tote)/i.test(item.label)) {
          score += 3;
        } else if (/casual|coffee|brunch|hangout/i.test(occasionRule.label) && /(jorts|denim|baby tee|hoodie|sneakers|shacket|cargo|tee)/i.test(item.label)) {
          score += 3;
        }
        // Color harmony: neutrals pair with anything; avoid repeating two non-neutral colors
        const color = item.color || "neutral";
        if (NEUTRAL_COLORS.has(color) || pickedColors.length === 0) {
          score += 2;
        } else if (!pickedColors.some((c) => !NEUTRAL_COLORS.has(c) && c !== color)) {
          score += 1;
        }
        // Texture contrast: reward contrasting textures over flat identical textures
        const texture = item.texture || "cotton";
        if (pickedTextures.length === 0 || !pickedTextures.includes(texture)) {
          score += 2;
        }
        return score;
      };

      const pickByCategory = (cat, pool, preferWarm = false, preferDressy = false) => {
        const candidates = pool
          .filter((i) => i.category === cat && !usedIds.has(i.id))
          .sort((a, b) => scoreCandidate(b, preferWarm, preferDressy) - scoreCandidate(a, preferWarm, preferDressy));
        if (candidates.length === 0) return null;
        const chosen = candidates[offset % candidates.length];
        usedIds.add(chosen.id);
        if (chosen.color) pickedColors.push(chosen.color);
        if (chosen.texture) pickedTextures.push(chosen.texture);
        return chosen;
      };

      const isDaytimeOrCarry = /(office|work|meeting|travel|trip|coffee|brunch|casual|errand|gym)/i.test(occasionRule.label);
      const isNightOrMinimal = /(date|dinner|wedding|party|night|gym)/i.test(occasionRule.label);

      const onePiece = allowOnePiece ? pickByCategory("onepiece", matchingItems, warmer, dressier) : null;
      const top = onePiece ? null : (pickByCategory("top", matchingItems, warmer, dressier) || pickByCategory("top", profileItems, warmer, dressier));
      const bottom = onePiece ? null : (pickByCategory("bottom", matchingItems, false, dressier) || pickByCategory("bottom", profileItems, false, dressier));
      const legwear = (onePiece || /(skirt|shorts|skort|jorts|dress)/i.test(bottom?.label || "") || warmer || /ski|winter/i.test(occasionRule.label))
        ? pickByCategory("legwear", profileItems, warmer, dressier)
        : null;
      const shoes = pickByCategory("shoes", matchingItems, false, dressier) || pickByCategory("shoes", profileItems, false, dressier);
      const outerwear = (!includeOuterwear || cooler || /gym|workout/i.test(occasionRule.label))
        ? null
        : warmer
          ? pickByCategory("outerwear", profileItems, true, dressier) || pickByCategory("outerwear", profileItems)
          : pickByCategory("outerwear", matchingItems, false, dressier);
      const bag = (isDaytimeOrCarry && (offset % 2 === 0 || /office|work|travel|trip/i.test(occasionRule.label)))
        ? pickByCategory("bag", profileItems, false, dressier)
        : null;
      const accessory = (!/gym|workout/i.test(occasionRule.label) && (!isNightOrMinimal || offset % 2 === 0))
        ? pickByCategory("accessory", profileItems, false, dressier)
        : null;

      return onePiece
        ? [onePiece, legwear, outerwear, shoes, bag, accessory].filter(Boolean)
        : [top, bottom, legwear, outerwear, shoes, bag, accessory].filter(Boolean);
    };

    const comboKey = (items) => items.map((i) => i.id).join("|");
    const firstCombo = buildCombo(baseOffset, {
      includeOuterwear: true,
      allowOnePiece: /wedding|gala|date/i.test(occasionRule.label) && (baseOffset % 2 === 0),
    });

    if (firstCombo.length === 0) {
      return {
        ok: false,
        reply: `You have ${user.items.length} item(s), but not enough matching pieces for a ${occasionRule.label}. ${occasionRule.fallbackTip}.`,
      };
    }

    const combos = [firstCombo];
    const seen = new Set([comboKey(firstCombo)]);

    // Try generating a second distinct outfit option (always contrasting: separates vs onepiece or rotated offset)
    const altWithDifferentOffset = buildCombo(baseOffset + 1, {
      includeOuterwear: true,
      allowOnePiece: !firstCombo.some((i) => i.category === "onepiece") && (baseOffset % 2 === 1),
    });
    if (altWithDifferentOffset.length > 0 && !seen.has(comboKey(altWithDifferentOffset))) {
      combos.push(altWithDifferentOffset);
      seen.add(comboKey(altWithDifferentOffset));
    } else if (!warmer) {
      const lighterAlt = buildCombo(baseOffset, { includeOuterwear: false, allowOnePiece: false });
      if (lighterAlt.length > 0 && !seen.has(comboKey(lighterAlt))) {
        combos.push(lighterAlt);
        seen.add(comboKey(lighterAlt));
      }
    }

    user.offset += 1;
    user.recentItemIds = [...new Set(combos.flat().map((i) => i.id))].slice(-12);

    user.lastOccasion = occasionRule;

    const { personality, humor, seriousness } = user.settings;
    let tonePrefix = "";
    if (personality === "editor") tonePrefix = "Editorial edit: ";
    else if (personality === "minimalist") tonePrefix = "Minimalist pick: ";
    else if (personality === "hype") tonePrefix = "You're gonna crush this! ";

    const intro = warmer
      ? `${tonePrefix}Added a warmer layer for your ${occasionRule.label}:`
      : cooler
        ? `${tonePrefix}Lighter and cooler picks for your ${occasionRule.label}:`
        : dressier
          ? `${tonePrefix}Let's dress it up for your ${occasionRule.label}:`
          : swap
            ? `${tonePrefix}Fresh mix for your ${occasionRule.label}:`
            : combos.length > 1
              ? `${tonePrefix}Here are ${combos.length} looks for ${occasionRule.label}:`
              : `${tonePrefix}Here's what I'd wear for ${occasionRule.label}:`;

    const toneFooter = [];
    if (humor === "high") toneFooter.push("Your closet is putting in work today.");
    if (seriousness === "strict") toneFooter.push("Stick strictly to these exact proportions and pieces.");

    const formattedOptions = combos.map((items, idx) => {
      const reason = explainOutfit(items, occasionRule, { warmer, optionIndex: idx });
      const breakdown = formatOutfitBreakdown(items);
      const header = combos.length === 1 ? "Look" : `Option ${idx + 1}`;
      return `${header}\n${breakdown}\n\nWhy I picked this: ${reason}`;
    });

    const outro = [
      ...toneFooter,
      `Say "swap" for another mix or "warmer" to add a layer.`,
    ].join(" ");

    return {
      ok: true,
      items: firstCombo,
      occasionLabel: occasionRule.label,
      reply: `${intro}\n\n${formattedOptions.join("\n\n")}\n\n${outro}`,
    };
  }

  saveBreakdownItems(userId, detectedItems) {
    const user = this.getOrCreateUser(userId);
    const saved = [];
    const unsure = [];
    for (const piece of detectedItems) {
      if (!piece.confident || piece.category === "unsure") {
        unsure.push(piece);
      } else {
        const item = this.addItem(userId, piece.label, 1, piece);
        saved.push(item);
      }
    }
    if (unsure.length > 0 && !user.pendingCategoryItem) {
      const firstUnsure = unsure[0];
      user.pendingCategoryItem = {
        label: firstUnsure.label,
        color: firstUnsure.color || "neutral",
        texture: firstUnsure.texture || "",
        tags: firstUnsure.tags || [],
      };
    }
    const lines = saved.map(
      (i) => `• ${CATEGORY_LABELS[i.category] || i.category}: ${i.label} [${i.color}, ${i.texture}]`
    );
    let reply = saved.length > 0
      ? `Broke down your outfit and saved ${saved.length} piece(s) to your private closet:\n\n${lines.join("\n")}`
      : `I checked your outfit photo.`;
    if (user.pendingCategoryItem) {
      reply += `\n\nI wasn't sure which category fits "${user.pendingCategoryItem.label}" — reply with top, bottom, legwear, outerwear, onepiece, shoes, bag, or accessory to save it too!`;
    }
    return {
      addedItems: saved,
      needsCategory: Boolean(user.pendingCategoryItem),
      reply,
    };
  }

  clearHistory(userId) {
    const user = this.getOrCreateUser(userId);
    user.history = [];
    user.lastOccasion = null;
    user.pendingCategoryItem = null;
    user.pendingOutfitPhoto = null;
  }

  /**
   * Handle an incoming message for a specific isolated userId and retain session history.
   */
  async handleMessage(params) {
    const user = this.getOrCreateUser(params.userId);
    const result = await this._processMessage(params);
    const userLabel = String(params.text || "").trim() || (params.imageDataUrl || params.attachments?.length ? "[uploaded photo]" : "");
    if (result?.reply && userLabel) {
      user.history.push(
        { role: "user", text: userLabel },
        { role: "assistant", text: result.reply }
      );
      if (user.history.length > 40) {
        user.history = user.history.slice(-40);
      }
    }
    return result;
  }

  async _processMessage({
    userId,
    text = "",
    attachments = [],
    imageDataUrl = "",
    settings = null,
    profile = null,
    imageAnalyzer = analyzeClothingImageWithGemini,
    outfitAnalyzer = analyzeOutfitBreakdownWithGemini,
    outfitReviewer = reviewOutfitWithGemini,
  }) {
    const user = this.getOrCreateUser(userId);
    if (settings && typeof settings === "object") {
      this.updateSettings(userId, settings);
    }
    if (profile && typeof profile === "object") {
      this.updateProfile(userId, profile);
    }
    const trimmed = String(text || "").trim();

    if (/^start$/i.test(trimmed)) {
      user.started = true;
      return {
        startedNow: true,
        reply:
          "Welcome to Fashionista! Your closet is private to this chat. Text a photo of your clothes (or type 'photo: navy blazer') to save them, then tell me your occasion (like 'date night' or 'office').",
      };
    }

    if (/^(help|commands|\?)$/i.test(trimmed)) {
      return {
        reply: [
          "Here are all the commands you can use in chat:",
          "- START — activate your private closet",
          "- photo: <item> (or send a photo) — save a piece",
          "- closet — view your saved clothes by category",
          "- remove: <item> — delete a saved piece",
          "- <occasion> (date night, office, wedding) — get outfits",
          "- vibe: <style> (old money, korean minimal, streetwear, coastal linen, monochrome)",
          "- inspo: <look> (or inspo photo) — recreate from your closet",
          "- warmer / cooler / dressier / swap — tweak the outfit",
          "- settings — view your current stylist tone",
          "- profile — view or set your personal style & body profile",
          "- personality: bestie | editor | minimalist | hype",
          "- humor: low | medium | high",
          "- seriousness: chill | balanced | strict",
          "- refresh — clear chat messages",
        ].join("\n"),
      };
    }

    if (/^(profile|my profile|setup profile)$/i.test(trimmed)) {
      const p = user.profile;
      const hasAny = Object.values(p).some(Boolean);
      const lines = hasAny
        ? [
            "Your Style & Body Profile:",
            "",
            p.gender ? `• Gender: ${p.gender}` : null,
            p.age ? `• Age: ${p.age}` : null,
            p.height ? `• Height: ${p.height}` : null,
            p.weight ? `• Weight: ${p.weight}` : null,
            p.bodyType ? `• Body type: ${p.bodyType}` : null,
            p.detailedBodyType ? `• Detailed body type: ${p.detailedBodyType}` : null,
            p.usualClothing ? `• Usually wears: ${p.usualClothing}` : null,
            p.styleGoal ? `• Style goal: ${p.styleGoal}` : null,
            "",
            "Just reply naturally in your own words (a paragraph or quick notes) whenever you want to update it!",
          ].filter((l) => l !== null)
        : [
            "No style profile saved yet. Just reply naturally in your own words — a paragraph or quick notes:",
            "",
            "• Gender & Age (e.g. Male, 27)",
            "• Height & Weight (e.g. 5'8\", 75 kg)",
            "• Body Type (e.g. skinny fat, athletic, curvy, slim)",
            "• Usually Wears (optional) — e.g. fitted shirts, oversized tees",
            "• Style Goal (optional) — how you want to change your style",
            "• Detailed Body Type (optional) — e.g. belly is big but hands are skinny, or thin with big hips",
          ];
      return {
        profile: { ...p },
        openProfile: true,
        reply: lines.join("\n"),
      };
    }

    if (looksLikeProfileInput(trimmed)) {
      const patch = await extractProfileWithAI({ text: trimmed });
      const updated = this.updateProfile(userId, patch);
      const summaryLines = [
        updated.gender ? `• Gender: ${updated.gender}` : null,
        updated.age ? `• Age: ${updated.age}` : null,
        updated.height ? `• Height: ${updated.height}` : null,
        updated.weight ? `• Weight: ${updated.weight}` : null,
        updated.bodyType ? `• Body type: ${updated.bodyType}` : null,
        updated.detailedBodyType ? `• Proportions: ${updated.detailedBodyType}` : null,
        updated.usualClothing ? `• Usually wears: ${updated.usualClothing}` : null,
        updated.styleGoal ? `• Style goal: ${updated.styleGoal}` : null,
      ].filter(Boolean);

      return {
        profile: updated,
        reply:
          summaryLines.length > 0
            ? `Got it! Here is what I saved to your personal profile:\n\n${summaryLines.join("\n")}\n\nAll future outfit recommendations will be tailored to your body, proportions, and style goals!`
            : "Got it! I saved your personal style profile and will tailor future outfits to your proportions, fit, and style goals.",
      };
    }

    if (/^(settings|tone|my settings)$/i.test(trimmed)) {
      const s = user.settings;
      return {
        settings: { ...s },
        reply: [
          `Your current stylist settings:`,
          `- Personality: ${s.personality} (bestie, editor, minimalist, hype)`,
          `- Humor: ${s.humor} (low, medium, high)`,
          `- Seriousness: ${s.seriousness} (chill, balanced, strict)`,
          ``,
          `To change any of them, text e.g. "personality: editor", "humor: high", or "seriousness: strict".`,
        ].join("\n"),
      };
    }

    const settingMatch = trimmed.match(/^(?:set\s+)?(personality|humor|seriousness)\s*[:=\s]\s*([a-z-]+)$/i);
    if (settingMatch) {
      const key = settingMatch[1].toLowerCase();
      const val = settingMatch[2].toLowerCase();
      const allowed = {
        personality: ["bestie", "editor", "minimalist", "hype"],
        humor: ["low", "medium", "high"],
        seriousness: ["chill", "balanced", "strict"],
      };
      if (!allowed[key].includes(val)) {
        return {
          reply: `Unknown ${key} "${val}". Choose one of: ${allowed[key].join(", ")}.`,
        };
      }
      const updated = this.updateSettings(userId, { [key]: val });
      return {
        settings: updated,
        reply: `Updated ${key} to "${val}". Ask for an outfit anytime to try the new vibe!`,
      };
    }

    if (/^(closet|list|my clothes)$/i.test(trimmed)) {
      const visibleItems = filterClosetForProfile(user.items, user.profile);
      if (visibleItems.length === 0) {
        return { reply: "Your private closet has 0 items. Send a photo or type 'photo: white shirt' to add one." };
      }
      const grouped = {};
      for (const item of visibleItems) {
        const label = CATEGORY_LABELS[item.category] || "Other";
        if (!grouped[label]) grouped[label] = [];
        grouped[label].push(`${item.label} [${item.color || "neutral"}, ${item.texture || "cotton"}]`);
      }
      const sections = Object.entries(grouped)
        .map(([cat, names]) => `${cat}:\n${names.map((n) => `- ${n}`).join("\n")}`)
        .join("\n\n");
      return { reply: `Your private closet (${visibleItems.length} items):\n\n${sections}` };
    }

    if (/^(remove:|delete:)/i.test(trimmed)) {
      const target = trimmed.replace(/^(remove:|delete:)\s*/i, "");
      const removed = this.removeItem(userId, target);
      if (!removed) {
        return { reply: `I couldn't find "${target}" in your private closet. Say "closet" to see what's saved.` };
      }
      return { reply: `Removed "${removed.label}" from your private closet. You now have ${user.items.length} item(s).` };
    }

    const hasExternalAI = Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY);

    // Resolve pending outfit photo choice ("save" pieces vs "review" outfit)
    if (user.pendingOutfitPhoto && !imageDataUrl && attachments.length === 0) {
      const isReviewChoice = /^(2|review|rate|critique|roast|fit check|outfit check|feedback)$/i.test(trimmed) ||
        /\b(review|rate|critique|feedback|fit check)\b/i.test(trimmed);
      const isSaveChoice = /^(1|save|store|closet|break\s*down|breakdown|pieces)$/i.test(trimmed) ||
        /\b(save|store|break\s*down|breakdown|pieces|closet)\b/i.test(trimmed);

      if (isReviewChoice) {
        const pending = user.pendingOutfitPhoto;
        user.pendingOutfitPhoto = null;
        const review = await outfitReviewer({
          imageUrl: pending.imageUrl,
          imageDataUrl: pending.imageDataUrl,
          caption: trimmed,
          userItems: user.items,
          settings: user.settings,
          profile: user.profile,
        });
        return {
          reviewedOutfit: true,
          reply: review || "I couldn't analyze that outfit photo right now—try sending it again with a quick note!",
        };
      }

      if (isSaveChoice) {
        const pending = user.pendingOutfitPhoto;
        user.pendingOutfitPhoto = null;
        const breakdown = pending.preAnalyzed || await outfitAnalyzer({
          imageUrl: pending.imageUrl,
          imageDataUrl: pending.imageDataUrl,
          caption: pending.caption || "",
        });
        if (breakdown?.items?.length > 0) {
          return this.saveBreakdownItems(userId, breakdown.items);
        }
        return {
          reply: "I couldn't separate individual pieces from that photo—try uploading closer shots of each piece or typing 'photo: <item>'.",
        };
      }
    }

    // Resolve pending category clarification if the AI wasn't sure about the last uploaded item
    if (user.pendingCategoryItem && !imageDataUrl && attachments.length === 0) {
      const catMatch = trimmed.match(/\b(top|bottom|legwear|outerwear|onepiece|one-piece|shoes|shoe|bag|bags|accessory|accessories)\b/i);
      if (catMatch) {
        let chosenCat = catMatch[1].toLowerCase();
        if (chosenCat === "one-piece") chosenCat = "onepiece";
        if (chosenCat === "shoe") chosenCat = "shoes";
        if (chosenCat === "bags") chosenCat = "bag";
        if (chosenCat === "accessories") chosenCat = "accessory";
        const pending = user.pendingCategoryItem;
        user.pendingCategoryItem = null;
        const item = this.addItem(userId, pending.label, 1, {
          label: pending.label,
          category: chosenCat,
          color: pending.color,
          texture: pending.texture,
          tags: pending.tags,
        });
        return {
          addedItem: item,
          reply: `Got it! Saved "${item.label}" under ${CATEGORY_LABELS[item.category] || item.category} (${item.color}, ${item.texture}). You now have ${user.items.length} item(s).`,
        };
      }
    }

    // Adding an item or analyzing an outfit via uploaded photo, MMS attachment, or explicit photo:/add: prefix
    const isInspoIntent = /^(vibe:|inspo:|recreate:)/i.test(trimmed) || ((attachments.length > 0 || imageDataUrl) && /(inspo|recreate|match this|like this)/i.test(trimmed));
    const hasNewPhoto = Boolean(imageDataUrl || attachments.some((a) => a?.url));
    const followUpReview = !hasNewPhoto && /\b(review|rate|critique|roast|fit check|outfit check|feedback)\b/i.test(trimmed) && /\b(it|this|outfit|fit|photo|look)\b/i.test(trimmed);
    const followUpBreakdown = !hasNewPhoto && /\b(break\s*down|breakdown|add\s*(?:it|this|pieces)?\s*to\s*(?:my\s*)?closet|save\s*(?:it|this|pieces))\b/i.test(trimmed);

    if (!isInspoIntent && (followUpReview || followUpBreakdown)) {
      if (!user.lastPhoto) {
        return {
          reply: "Send an outfit photo first (tap +), and I'll break it down into pieces or review it for you!",
        };
      }
      const { imageUrl: lastUrl, imageDataUrl: lastDataUrl } = user.lastPhoto;
      if (followUpReview) {
        const review = await outfitReviewer({
          imageUrl: lastUrl,
          imageDataUrl: lastDataUrl,
          caption: trimmed,
          userItems: user.items,
          settings: user.settings,
          profile: user.profile,
        });
        return {
          reviewedOutfit: true,
          reply: review || "I couldn't review that photo—try uploading it again with a note!",
        };
      }
      const breakdown = await outfitAnalyzer({
        imageUrl: lastUrl,
        imageDataUrl: lastDataUrl,
        caption: trimmed,
      });
      if (breakdown?.items?.length > 0) {
        return this.saveBreakdownItems(userId, breakdown.items);
      }
      return {
        reply: "I couldn't separate individual pieces from that photo—try uploading closer shots of each piece or typing 'photo: <item>'.",
      };
    }

    if (!isInspoIntent && (imageDataUrl || attachments.length > 0 || /^(photo:|add:|closet:)/i.test(trimmed))) {
      const firstMediaUrl = attachments.find((a) => a?.url)?.url || "";
      if (imageDataUrl || firstMediaUrl) {
        user.lastPhoto = { imageUrl: firstMediaUrl, imageDataUrl };
      }
      const wantsReview = (imageDataUrl || firstMediaUrl) &&
        /\b(review|rate|critique|roast|fit check|outfit check|feedback|how do i look|how does this look)\b/i.test(trimmed);
      const wantsBreakdownSave = (imageDataUrl || firstMediaUrl) &&
        /\b(break\s*down|breakdown|save\s*pieces|store\s*pieces|save\s*outfit|add\s*pieces|all\s*pieces|save\s*to\s*closet)\b/i.test(trimmed);

      if (wantsReview) {
        const review = await outfitReviewer({
          imageUrl: firstMediaUrl,
          imageDataUrl,
          caption: trimmed,
          userItems: user.items,
          settings: user.settings,
          profile: user.profile,
        });
        return {
          reviewedOutfit: true,
          reply: review || "I couldn't review that outfit photo right now—try sending it again!",
        };
      }

      if (wantsBreakdownSave) {
        const breakdown = await outfitAnalyzer({
          imageUrl: firstMediaUrl,
          imageDataUrl,
          caption: trimmed,
        });
        if (breakdown?.items?.length > 0) {
          return this.saveBreakdownItems(userId, breakdown.items);
        }
        return {
          reply: "I couldn't read the individual clothing pieces from that photo—please try sending a clearer photo!",
        };
      }

      // If no explicit mode was stated on a real photo upload, check if it's a full multi-piece outfit
      if ((imageDataUrl || firstMediaUrl) && !/^(photo:|add:|closet:)/i.test(trimmed) && imageAnalyzer === analyzeClothingImageWithGemini) {
        const breakdown = await outfitAnalyzer({
          imageUrl: firstMediaUrl,
          imageDataUrl,
          caption: trimmed,
        });
        if (breakdown?.items?.length > 1) {
          user.pendingOutfitPhoto = {
            imageUrl: firstMediaUrl,
            imageDataUrl,
            caption: trimmed,
            preAnalyzed: breakdown,
          };
          return {
            needsOutfitAction: true,
            reply: [
              `Nice fit! I spotted ${breakdown.items.length} pieces in this outfit.`,
              "",
              "What would you like me to do with it?",
              "1. Break it down into individual pieces and save them to your closet (reply \"save\")",
              "2. Give you a full outfit review & styling feedback (reply \"review\")",
            ].join("\n"),
          };
        }
      }

      const visionTag = (imageDataUrl || firstMediaUrl)
        ? await imageAnalyzer({ imageUrl: firstMediaUrl, imageDataUrl, caption: trimmed })
        : null;

      if (visionTag && (!visionTag.confident || visionTag.category === "unsure")) {
        user.pendingCategoryItem = {
          label: visionTag.label,
          color: visionTag.color || "neutral",
          texture: visionTag.texture || "",
          tags: visionTag.tags || [],
        };
        return {
          needsCategory: true,
          pendingItem: user.pendingCategoryItem,
          reply: [
            `I spotted "${visionTag.label}" in your photo, but I'm not sure which category fits it best.`,
            "",
            "Which category should I put it under?",
            "• top",
            "• bottom",
            "• legwear (stockings, tights, socks, leggings)",
            "• outerwear",
            "• onepiece (dress, jumpsuit, overalls)",
            "• shoes",
            "• bag",
            "• accessory (hats, belts, jewelry, scarves, eyewear)",
          ].join("\n"),
        };
      }

      const item = this.addItem(
        userId,
        trimmed || visionTag?.label || "Photo item",
        imageDataUrl ? 1 : attachments.length,
        visionTag || {}
      );
      return {
        addedItem: item,
        reply: `Saved "${item.label}" (${item.category}, ${item.color}, ${item.texture}, ${item.tags.join("/")}) to your private closet. You now have ${user.items.length} item(s). Tell me where you're headed anytime!`,
      };
    }

    // If an inspo image is attached, analyze it for context
    let promptText = trimmed;
    if (isInspoIntent && attachments.length > 0) {
      const firstMediaUrl = attachments.find((a) => a?.url)?.url;
      if (firstMediaUrl) {
        const visionInspo = await analyzeInspoImageWithGemini({ imageUrl: firstMediaUrl, caption: trimmed });
        if (visionInspo) {
          promptText = `${trimmed} (Inspo photo aesthetic: ${visionInspo.aesthetic || ""}, ${visionInspo.summary || ""})`;
        }
      }
    }

    // When an AI key is active, let the AI handle all outfit, vibe, and follow-up requests naturally without rigid syntax
    if (!hasExternalAI) {
      if (/^(vibe:|inspo:|recreate:)/i.test(trimmed)) {
        const aesthetic = detectAestheticVibe(promptText) || AESTHETIC_PLAYBOOK.old_money;
        const profileItems = filterClosetForProfile(user.items, user.profile);
        return recreateAestheticFromCloset({ aesthetic, userItems: profileItems, settings: user.settings });
      }
      if (user.lastOccasion && /(warmer|cold|chilly|layer|jacket)/i.test(trimmed)) {
        return this.recommendOutfit(userId, user.lastOccasion, { warmer: true });
      }
      if (user.lastOccasion && /(cooler|lighter|hot|breathable|remove layer)/i.test(trimmed)) {
        return this.recommendOutfit(userId, user.lastOccasion, { cooler: true });
      }
      if (user.lastOccasion && /(dressier|fancier|formal|elevate|dress up)/i.test(trimmed)) {
        return this.recommendOutfit(userId, user.lastOccasion, { dressier: true });
      }
      if (user.lastOccasion && /(swap|different|another|else|change)/i.test(trimmed)) {
        return this.recommendOutfit(userId, user.lastOccasion, { swap: true });
      }
    }

    // Delegate natural-language occasion, inspo, and follow-up requests to the AI stylist
    return runStylistAgent({
      text: promptText,
      userItems: user.items,
      settings: user.settings,
      profile: user.profile,
      history: user.history,
      recommendForOccasion: (occasion) => {
        const aesthetic = detectAestheticVibe(promptText);
        const profileItems = filterClosetForProfile(user.items, user.profile);
        if (aesthetic) {
          return recreateAestheticFromCloset({ aesthetic, userItems: profileItems, settings: user.settings });
        }
        return this.recommendOutfit(userId, occasion);
      },
    });
  }
}
