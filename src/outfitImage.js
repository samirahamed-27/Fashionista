import crypto from "node:crypto";

/**
 * In-memory store for generated outfit images (PNG from Gemini or fallback SVG lookbook card).
 */
export class OutfitImageStore {
  constructor(maxImages = 50) {
    this.maxImages = maxImages;
    this.images = new Map();
  }

  save({ buffer, mimeType }) {
    const id = crypto.randomBytes(10).toString("hex");
    const ext = mimeType === "image/png" ? "png" : mimeType === "image/jpeg" ? "jpg" : "svg";
    const key = `${id}.${ext}`;
    this.images.set(key, { buffer, mimeType });
    if (this.images.size > this.maxImages) {
      const oldest = this.images.keys().next().value;
      this.images.delete(oldest);
    }
    return key;
  }

  get(key) {
    return this.images.get(key) || null;
  }
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildFallbackSvg({ occasion, items }) {
  const safeOccasion = escapeXml(occasion || "Outfit Lookbook");
  const lines = (items || []).slice(0, 5).map((item, idx) => {
    const y = 135 + idx * 42;
    const label = escapeXml(item.label || item);
    return `<rect x="36" y="${y - 24}" width="528" height="34" rx="8" fill="#1e293b" stroke="#334155"/>
    <text x="52" y="${y - 2}" fill="#f8fafc" font-family="-apple-system, sans-serif" font-size="15">${idx + 1}. ${label}</text>`;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="380" viewBox="0 0 600 380">
  <rect width="600" height="380" rx="18" fill="#0f172a"/>
  <rect x="16" y="16" width="568" height="348" rx="14" fill="#111827" stroke="#1f2937"/>
  <text x="36" y="54" fill="#93c5fd" font-family="-apple-system, sans-serif" font-size="12" font-weight="700" letter-spacing="1.2">FASHIONISTA LOOKBOOK (SIMULATED PREVIEW)</text>
  <text x="36" y="88" fill="#f8fafc" font-family="-apple-system, sans-serif" font-size="24" font-weight="700">${safeOccasion}</text>
  ${lines.join("\n  ")}
  <text x="36" y="346" fill="#9ca3af" font-family="-apple-system, sans-serif" font-size="12">Set GEMINI_API_KEY for AI-generated outfit photography</text>
</svg>`;

  return {
    buffer: Buffer.from(svg, "utf8"),
    mimeType: "image/svg+xml",
    simulated: true,
  };
}

/**
 * Generate an outfit lookbook photo using Gemini image generation,
 * falling back to a clean SVG lookbook card if Gemini is unavailable or times out.
 */
export async function generateOutfitImage({
  occasion,
  items,
  geminiKey = process.env.GEMINI_API_KEY || "",
  fetchImpl = fetch,
}) {
  if (!geminiKey || !items || items.length === 0) {
    return buildFallbackSvg({ occasion, items });
  }

  const itemDescriptions = items.map((i) => i.label || i).join(", ");
  const prompt = `Create a clean, editorial flat-lay fashion lookbook photograph on a soft neutral background for a ${occasion || "casual"} outfit featuring only these items: ${itemDescriptions}. No text, no watermarks, high-resolution studio lighting.`;

  const models = process.env.GEMINI_IMAGE_MODEL
    ? [process.env.GEMINI_IMAGE_MODEL]
    : ["gemini-2.5-flash-image", "gemini-2.0-flash-exp-image-generation"];

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;

    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
        }),
        signal: AbortSignal.timeout(6500),
      });

      if (!res.ok) continue;

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const imgPart = parts.find((p) => p.inlineData?.data && p.inlineData?.mimeType);
      if (imgPart) {
        return {
          buffer: Buffer.from(imgPart.inlineData.data, "base64"),
          mimeType: imgPart.inlineData.mimeType,
          simulated: false,
        };
      }
    } catch {
      // Try next model or fall back to SVG card
    }
  }

  return buildFallbackSvg({ occasion, items });
}
