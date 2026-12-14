/**
 * Curated Pinterest-style outfit aesthetic formulas.
 * Maps popular lookbook vibes onto items the user already owns (never invents clothes).
 */

export const AESTHETIC_PLAYBOOK = {
  old_money: {
    key: "old_money",
    label: "Old Money",
    aliases: ["old money", "quiet luxury", "classic prep", "preppy"],
    preferredColors: ["navy", "white", "cream", "beige", "olive", "brown", "camel", "charcoal"],
    preferredKeywords: ["blazer", "linen", "oxford", "chinos", "loafer", "sweater", "coat", "trouser"],
    formulaNote: "Clean tailored proportions, breathable natural fabrics, and understated neutral tones",
    missingTip: "a tailored blazer, oxford/linen shirt, chinos, or suede loafers",
  },
  korean_minimal: {
    key: "korean_minimal",
    label: "Korean Minimal",
    aliases: ["korean minimal", "korean", "k-fashion", "seoul"],
    preferredColors: ["black", "charcoal", "white", "grey", "gray", "beige", "navy", "indigo"],
    preferredKeywords: ["korean", "pants", "trouser", "overshirt", "coat", "sweater", "sneaker", "loafer", "denim"],
    formulaNote: "Relaxed, clean-lined silhouettes with tonal layering and minimal contrast",
    missingTip: "wide/tailored pants, a clean crewneck or overshirt, and minimalist sneakers",
  },
  streetwear: {
    key: "streetwear",
    label: "Streetwear",
    aliases: ["streetwear", "street style", "urban", "skate"],
    preferredColors: ["black", "charcoal", "denim", "olive", "white", "grey", "indigo"],
    preferredKeywords: ["hoodie", "sneaker", "jeans", "shorts", "graphic", "jacket", "tee", "denim"],
    formulaNote: "Relaxed proportions anchored by sneakers, denim or cargos, and a statement layer",
    missingTip: "a hoodie or graphic tee, relaxed jeans/shorts, and clean sneakers",
  },
  coastal_linen: {
    key: "coastal_linen",
    label: "Coastal Linen",
    aliases: ["coastal", "linen", "riviera", "resort", "summer chic"],
    preferredColors: ["white", "beige", "cream", "ivory", "blue", "olive", "tan", "brown"],
    preferredKeywords: ["linen", "shirt", "chinos", "shorts", "loafer", "sandal", "sneaker"],
    formulaNote: "Breezy, sun-washed neutrals with effortless rolled-sleeve texture",
    missingTip: "a linen button-down, light chinos or shorts, and loafers/sneakers",
  },
  monochrome: {
    key: "monochrome",
    label: "Monochrome",
    aliases: ["monochrome", "all black", "tonal", "minimalist"],
    preferredColors: ["black", "charcoal", "grey", "gray", "white", "navy"],
    preferredKeywords: ["black", "charcoal", "white", "navy", "coat", "sweater", "jeans", "trouser"],
    formulaNote: "Head-to-toe tonal dressing in one cohesive color family",
    missingTip: "matching dark or light separates in the same color family",
  },
};

export function detectAestheticVibe(text) {
  const lower = String(text || "").toLowerCase();
  for (const aesthetic of Object.values(AESTHETIC_PLAYBOOK)) {
    if (aesthetic.aliases.some((alias) => lower.includes(alias))) {
      return aesthetic;
    }
  }
  return null;
}

function scoreItemForAesthetic(item, aesthetic) {
  const lower = item.label.toLowerCase();
  let score = 0;
  if (aesthetic.preferredColors.includes(item.color)) score += 3;
  for (const kw of aesthetic.preferredKeywords) {
    if (lower.includes(kw)) score += 2;
  }
  return score;
}

export function recreateAestheticFromCloset({ aesthetic, userItems = [], settings = {} }) {
  if (!userItems || userItems.length === 0) {
    return {
      ok: false,
      reply: `Your private closet is empty. Text a photo of your clothes first, then ask for a ${aesthetic.label} look!`,
    };
  }

  const pickBest = (category, excludeIds = new Set()) => {
    const candidates = userItems
      .filter((i) => i.category === category && !excludeIds.has(i.id))
      .sort((a, b) => scoreItemForAesthetic(b, aesthetic) - scoreItemForAesthetic(a, aesthetic));
    return candidates[0] || null;
  };

  const onepiece = pickBest("onepiece");
  const top = pickBest("top");
  const bottom = pickBest("bottom");
  const outerwear = pickBest("outerwear");
  const shoes = pickBest("shoes");

  const chosen = onepiece
    ? [onepiece, outerwear, shoes].filter(Boolean)
    : [top, bottom, outerwear, shoes].filter(Boolean);

  if (chosen.length === 0) {
    return {
      ok: false,
      reply: `I checked your closet for a ${aesthetic.label} look, but you don't have enough matching pieces yet. Try adding ${aesthetic.missingTip}.`,
    };
  }

  const totalScore = chosen.reduce((sum, item) => sum + scoreItemForAesthetic(item, aesthetic), 0);
  const categoryLabels = {
    top: "Top",
    bottom: "Bottom",
    outerwear: "Outerwear",
    onepiece: "One-piece",
    shoes: "Shoes",
    accessory: "Accessory",
  };

  const breakdown = chosen
    .map((item) => `${categoryLabels[item.category] || "Item"}: ${item.label}`)
    .join("\n");

  const prefix =
    settings.personality === "editor"
      ? "Editorial inspo edit: "
      : settings.personality === "hype"
        ? "Nailed that Pinterest energy! "
        : "";

  const caveat =
    totalScore < 4
      ? `\n\nTip to get even closer to ${aesthetic.label}: consider adding ${aesthetic.missingTip}.`
      : "";

  return {
    ok: true,
    items: chosen,
    occasionLabel: aesthetic.label,
    reply: `${prefix}Here is your **${aesthetic.label}** Pinterest-inspired look built only from your closet:\n\nWhy this nails the vibe: ${aesthetic.formulaNote}.\n${breakdown}${caveat}`,
  };
}
