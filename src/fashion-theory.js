/**
 * Fashion Theory, Color Theory, Proportions & Gen-Z Layering Knowledge Base.
 * Grounded in:
 * - 60-30-10 Color Rule & neutral anchoring
 * - Rule of Thirds (1/3-2/3 or 2/3-1/3 proportions, avoiding 50/50 splits)
 * - Sandwich Method (balancing top/outerwear weight & color with footwear)
 * - Body-proportion dressing (balancing shoulders, midsection, hips, height)
 * - Gen-Z / Pinterest / Instagram Reels layering (double tops, skirt-over-pants, double skirts, legwear)
 */

export const VALID_CATEGORIES = [
  "top",
  "bottom",
  "legwear",
  "outerwear",
  "onepiece",
  "shoes",
  "bag",
  "accessory",
];

export const CATEGORY_LABELS = {
  top: "Top",
  bottom: "Bottom",
  legwear: "Legwear (Bottom Layer)",
  outerwear: "Outerwear",
  onepiece: "One-piece",
  shoes: "Shoes",
  bag: "Bag",
  accessory: "Accessory",
};

export const FASHION_THEORY_RULES = [
  "COLOR THEORY (60-30-10 Rule): Anchor ~60% of the fit in a dominant base (often a neutral like black, navy, charcoal, beige, ivory, or denim), ~30% in a supporting layer/top, and ~10% in an accent or hardware/shoe/bag contrast.",
  "RULE OF THIRDS: Avoid boring 50/50 horizontal splits at the hip. Use a 1/3 top + 2/3 bottom ratio (tucked/cropped top + high-waisted or wide-leg bottom) or a 2/3 longline outer layer + 1/3 bottom.",
  "SANDWICH METHOD: Echo the color or visual weight of your top/outerwear in your shoes (e.g., chunky black boots balanced by a black leather jacket or bag; brown knit balanced by brown suede loafers).",
  "TEXTURE THEORY & CONTRAST: Never make an outfit look flat—pair contrasting textures for depth (e.g., chunky knit + sleek leather/satin, crisp linen/poplin + matte suede/denim, sheer stockings/mesh/lace + structured wool/cargo, corduroy + soft cotton jersey). Mention the texture pairing in your reasoning.",
  "GEN-Z & IG/PINTEREST LAYERING: When the closet allows, build dimension with intentional layering — double tops (fitted baby tee, turtleneck, or mesh under an unbuttoned shirt/overshirt), double skirts or a mini skirt layered over wide-leg pants/cargos, and legwear (black full-length stockings, sheer tights, leg warmers) under skirts, shorts, or dresses.",
  "TREND & HASHTAG FLUENCY: Draw inspiration from Pinterest boards and Instagram Reels/Posts (#OOTD, #GRWM, #GenZFashion, #StreetStyle, #LayeringFits, #IndieSleaze, #Balletcore, #KoreanMinimal, #OldMoney).",
];

export function getBodyProportionGuidance(profile = {}) {
  const combined = [
    profile.bodyType,
    profile.detailedBodyType,
    profile.height,
    profile.weight,
    profile.styleGoal,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (!combined) return [];

  const tips = [];
  if (/(belly|stomach|tummy|midsection|skinny\s*fat|apple|round|don'?t look fat|slim)/.test(combined)) {
    tips.push(
      "Midsection & Skinny-Fat Balance: Use an open 2/3 outer layer (unbuttoned overshirt, blazer, or structured jacket) over a darker/monochrome vertical base column to elongate the torso. Avoid clingy mid-torso fabrics; add subtle structure at the shoulders."
    );
  }
  if (/(short\s*shoulders|narrow\s*shoulders|pear|wide\s*hips|big\s*hips|hips)/.test(combined)) {
    tips.push(
      "Shoulder-to-Hip Balance: Draw visual weight upward with layered collars, structured jackets, lighter/textured tops, or boxy overshirts while keeping bottoms clean and draped."
    );
  }
  if (/(broad\s*shoulders|inverted\s*triangle|muscular)/.test(combined)) {
    tips.push(
      "Broad Shoulder Balance: Keep tops sleeker and darker, and add volume on the bottom (wide-leg trousers, cargos, pleated skirts) for balanced 1/3-2/3 proportions."
    );
  }
  if (/(slim\s*hands|slim\s*arms|skinny\s*arms)/.test(combined)) {
    tips.push(
      "Slim Arms Balance: Rolled cuffs, textured knits, or layered long-sleeve + short-sleeve shirts add effortless volume to the upper frame."
    );
  }
  if (/(5'[0-5]|petite|short)/.test(combined)) {
    tips.push(
      "Elongating Frame: Favor 1/3 top + 2/3 bottom proportions, monochrome color columns, and matching shoe-to-pant tones to lengthen the leg line."
    );
  }
  return tips;
}

export function filterClosetForProfile(items = [], profile = {}) {
  const gender = String(profile?.gender || "").trim().toLowerCase();
  const isMale = /\b(male|man|boy|guy|men|mens)\b/.test(gender) && !/\b(female|woman|girl)\b/.test(gender);
  if (!isMale) return items;

  const feminineRegex = /\b(slip dress|wrap dress|dress|mini skirt|midi skirt|skirt|skort|corset|camisole|cami|baby tee|crop top|tube top|halter|bodysuit|blouse|peplum|romper|saree|stockings?|tights|fishnets?|pantyhose|leg warmers?|lace-trim|lace|tulle|chiffon|knee-high|thigh-high|mary janes|ballet flats|kitten heels|heels|stilettos|pumps|slingbacks|wedges|claw clip|headband|ribbon|bow|hobo bag|shoulder bag|purse|clutch|wristlet|minaudiere)\b/i;
  const filtered = items.filter((item) => !item.isSample || !feminineRegex.test(item.label || ""));
  return filtered.length > 0 ? filtered : items;
}

export function buildFashionTheoryPrompt(profile = {}) {
  const bodyTips = getBodyProportionGuidance(profile);
  return [
    ...FASHION_THEORY_RULES,
    ...(bodyTips.length > 0 ? ["PERSONALIZED PROPORTION RULES:", ...bodyTips] : []),
  ].join("\n");
}
