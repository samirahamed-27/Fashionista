import fs from "node:fs/promises";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import type {
  SelectedOutfitItemSnapshot,
  StorageProvider,
  SwapOption,
  TripDayOutfit,
  TripWeatherForecast,
  WeatherContext,
} from "../types/wardrobe.js";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;
const BG_COLOR = "#F7F5F0";

export interface ComposeOutfitCardInput {
  userHash: string;
  outfitLogId: string;
  occasionText: string;
  weatherContext: WeatherContext;
  selectedItems: SelectedOutfitItemSnapshot[];
  swapOptions: SwapOption[];
  variantSuffix?: string;
}

export interface ComposeTripCapsuleCardInput {
  userHash: string;
  capsuleId: string;
  city: string;
  days: number;
  occasionText: string;
  forecast: TripWeatherForecast;
  capsuleItems: SelectedOutfitItemSnapshot[];
  dailyOutfits: TripDayOutfit[];
}

export interface ComposeOutfitCardResult {
  cardImageUrl: string;
  cardBuffer: Buffer;
  renderMs: number;
}

export interface OutfitCardComposer {
  composeOutfitCard(input: ComposeOutfitCardInput): Promise<ComposeOutfitCardResult>;
  composeTripCapsuleCard?(
    input: ComposeTripCapsuleCardInput,
  ): Promise<ComposeOutfitCardResult>;
}

function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function buildHeaderSvg(params: {
  title: string;
  badgeLabel: string;
  pillText: string;
}): Buffer {
  const title = escapeXml(truncateText(params.title, 38));
  const badgeLabel = escapeXml(params.badgeLabel);
  const pillText = escapeXml(truncateText(params.pillText, 48));
  const pillWidth = Math.min(820, Math.max(280, pillText.length * 13 + 56));

  const svg = `
    <svg width="${CARD_WIDTH}" height="196" xmlns="http://www.w3.org/2000/svg">
      <rect width="${CARD_WIDTH}" height="196" fill="${BG_COLOR}"/>
      <text x="64" y="60" font-family="Georgia, serif" font-size="24" letter-spacing="4" fill="#8C7E6A">FASHIONISTA</text>
      <text x="1016" y="60" text-anchor="end" font-family="Helvetica Neue, Arial, sans-serif" font-size="20" fill="#A09483">${badgeLabel}</text>
      <text x="64" y="120" font-family="Georgia, serif" font-size="44" font-weight="bold" fill="#1F1C18">${title}</text>
      <rect x="64" y="140" width="${pillWidth}" height="40" rx="20" fill="#ECE6DA"/>
      <text x="90" y="166" font-family="Helvetica Neue, Arial, sans-serif" font-size="20" font-weight="600" fill="#4A4236">${pillText}</text>
    </svg>
  `;
  return Buffer.from(svg);
}

function buildFooterSvg(swapOptions: SwapOption[]): Buffer {
  const swap1 = swapOptions.find((s) => s.key === "1");
  const swap2 = swapOptions.find((s) => s.key === "2");

  const parts: string[] = [];
  if (swap1) parts.push(`Reply 1 for ${truncateText(swap1.label, 22)}`);
  if (swap2) parts.push(`2 for ${truncateText(swap2.label, 22)}`);
  parts.push("WEAR to save");
  const footerLine = escapeXml(parts.join(" · "));

  const svg = `
    <svg width="${CARD_WIDTH}" height="124" xmlns="http://www.w3.org/2000/svg">
      <rect width="${CARD_WIDTH}" height="124" fill="${BG_COLOR}"/>
      <rect x="56" y="18" width="968" height="72" rx="18" fill="#1F1C18"/>
      <text x="540" y="62" text-anchor="middle" font-family="Helvetica Neue, Arial, sans-serif" font-size="23" font-weight="600" fill="#F7F5F0">${footerLine}</text>
    </svg>
  `;
  return Buffer.from(svg);
}

function buildCapsuleFooterSvg(
  dailyOutfits: TripDayOutfit[],
  capsuleItems: SelectedOutfitItemSnapshot[],
): Buffer {
  const byId = new Map(capsuleItems.map((i) => [i.id, i]));
  const lines = dailyOutfits.slice(0, 3).map((d) => {
    const names = d.itemIds
      .map((id) => byId.get(id)?.sub_type)
      .filter((n): n is string => Boolean(n))
      .slice(0, 3)
      .join(" + ");
    return escapeXml(truncateText(`Day ${d.day}: ${names || d.label}`, 64));
  });

  if (dailyOutfits.length > 3) {
    lines[2] = escapeXml(
      truncateText(
        `${lines[2]} (+${dailyOutfits.length - 3} more days)`,
        68,
      ),
    );
  }

  const rowText = lines
    .map(
      (line, idx) =>
        `<text x="84" y="${46 + idx * 28}" font-family="Helvetica Neue, Arial, sans-serif" font-size="20" font-weight="600" fill="#F7F5F0">${line}</text>`,
    )
    .join("");

  const svg = `
    <svg width="${CARD_WIDTH}" height="136" xmlns="http://www.w3.org/2000/svg">
      <rect width="${CARD_WIDTH}" height="136" fill="${BG_COLOR}"/>
      <rect x="56" y="10" width="968" height="110" rx="18" fill="#1F1C18"/>
      ${rowText}
    </svg>
  `;
  return Buffer.from(svg);
}

function buildCardFrameSvg(params: {
  width: number;
  height: number;
  category: string;
  label: string;
}): Buffer {
  const label = escapeXml(truncateText(params.label, 28));
  const category = escapeXml(params.category.toUpperCase());
  const svg = `
    <svg width="${params.width}" height="${params.height}" xmlns="http://www.w3.org/2000/svg">
      <rect x="1" y="1" width="${params.width - 2}" height="${params.height - 2}" rx="28" fill="#FFFFFF" stroke="#E5DFD3" stroke-width="2"/>
      <rect x="1" y="${params.height - 74}" width="${params.width - 2}" height="73" rx="0" fill="#FAF8F3"/>
      <line x1="24" y1="${params.height - 74}" x2="${params.width - 24}" y2="${params.height - 74}" stroke="#EFEAE0" stroke-width="1.5"/>
      <text x="26" y="${params.height - 44}" font-family="Helvetica Neue, Arial, sans-serif" font-size="15" font-weight="700" letter-spacing="1.5" fill="#9A8C78">${category}</text>
      <text x="26" y="${params.height - 19}" font-family="Helvetica Neue, Arial, sans-serif" font-size="22" font-weight="600" fill="#231F1A">${label}</text>
    </svg>
  `;
  return Buffer.from(svg);
}

async function buildPlaceholderGarmentPng(label: string): Promise<Buffer> {
  const text = escapeXml(truncateText(label, 24));
  const svg = `
    <svg width="320" height="320" xmlns="http://www.w3.org/2000/svg">
      <rect width="320" height="320" rx="24" fill="#EFEAE0"/>
      <text x="160" y="166" text-anchor="middle" font-family="Helvetica Neue, Arial, sans-serif" font-size="22" fill="#6F6556">${text}</text>
    </svg>
  `;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export class SharpOutfitCardComposer implements OutfitCardComposer {
  private readonly storage: StorageProvider;
  private readonly fetchImpl: typeof fetch;
  private readonly localCutoutsDir?: string;
  private readonly localPublicBaseUrl?: string;

  constructor(options: {
    storage: StorageProvider;
    fetchImpl?: typeof fetch;
    localCutoutsDir?: string;
    localPublicBaseUrl?: string;
  }) {
    this.storage = options.storage;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.localCutoutsDir = options.localCutoutsDir;
    this.localPublicBaseUrl = options.localPublicBaseUrl?.replace(/\/+$/, "");
  }

  private async loadImageBuffer(url: string): Promise<Buffer | null> {
    if (!url) return null;

    if (url.startsWith("data:")) {
      const idx = url.indexOf(",");
      if (idx === -1) return null;
      return Buffer.from(url.slice(idx + 1), "base64");
    }

    if (
      this.localCutoutsDir &&
      this.localPublicBaseUrl &&
      url.startsWith(`${this.localPublicBaseUrl}/`)
    ) {
      const rel = url.slice(this.localPublicBaseUrl.length + 1);
      const base = path.resolve(this.localCutoutsDir);
      const target = path.resolve(base, rel);
      if (target.startsWith(base + path.sep)) {
        try {
          return await fs.readFile(target);
        } catch {
          // Fall through to HTTP fetch
        }
      }
    }

    if (!/^https?:\/\//i.test(url)) {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return Buffer.from(arr);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchGarmentImage(item: SelectedOutfitItemSnapshot): Promise<Buffer> {
    const cutoutBuf = await this.loadImageBuffer(item.cutoutImageUrl);
    if (cutoutBuf) return cutoutBuf;

    const sourceBuf = await this.loadImageBuffer(item.sourceImageUrl);
    if (sourceBuf) return sourceBuf;

    return buildPlaceholderGarmentPng(item.sub_type);
  }

  private async buildGarmentGridComposites(
    items: SelectedOutfitItemSnapshot[],
    gridBottom: number,
  ): Promise<OverlayOptions[]> {
    const sliced = items.slice(0, 6);
    if (sliced.length === 0) return [];

    const downloaded = await Promise.all(
      sliced.map((item) => this.fetchGarmentImage(item)),
    );

    const gridTop = 206;
    const gridLeft = 56;
    const gridRight = CARD_WIDTH - 56;
    const gridWidth = gridRight - gridLeft;
    const gridHeight = gridBottom - gridTop;
    const gap = 22;

    const cols = sliced.length === 1 ? 1 : 2;
    const rows = Math.ceil(sliced.length / cols);
    const cellWidth = Math.floor((gridWidth - gap * (cols - 1)) / cols);
    const cellHeight = Math.floor((gridHeight - gap * (rows - 1)) / rows);

    const garmentPadding = 20;
    const labelFooterHeight = 76;
    const maxImgW = Math.max(64, cellWidth - garmentPadding * 2);
    const maxImgH = Math.max(64, cellHeight - garmentPadding * 2 - labelFooterHeight);

    const overlays: OverlayOptions[] = [];

    for (let i = 0; i < sliced.length; i++) {
      const item = sliced[i]!;
      const rawBuf = downloaded[i]!;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cardLeft = gridLeft + col * (cellWidth + gap);
      const cardTop = gridTop + row * (cellHeight + gap);

      overlays.push({
        input: buildCardFrameSvg({
          width: cellWidth,
          height: cellHeight,
          category: item.category,
          label: `${item.colors[0] ? `${item.colors[0]} ` : ""}${item.sub_type}`,
        }),
        left: cardLeft,
        top: cardTop,
      });

      const resizedGarment = await sharp(rawBuf)
        .ensureAlpha()
        .resize(maxImgW, maxImgH, {
          fit: "contain",
          background: { r: 255, g: 255, b: 255, alpha: 0 },
        })
        .png()
        .toBuffer();

      overlays.push({
        input: resizedGarment,
        left: cardLeft + garmentPadding,
        top: cardTop + garmentPadding,
      });
    }

    return overlays;
  }

  async composeOutfitCard(
    input: ComposeOutfitCardInput,
  ): Promise<ComposeOutfitCardResult> {
    const startedAt = performance.now();
    const city = input.weatherContext.city || "Local";
    const temp =
      typeof input.weatherContext.tempC === "number"
        ? `${Math.round(input.weatherContext.tempC)}°C`
        : "20°C";
    const cond =
      input.weatherContext.conditionLabel ||
      input.weatherContext.condition ||
      "Mild";

    const gridOverlays = await this.buildGarmentGridComposites(
      input.selectedItems,
      CARD_HEIGHT - 134,
    );

    const composites: OverlayOptions[] = [
      {
        input: buildHeaderSvg({
          title: input.occasionText,
          badgeLabel: "PRIVATE CLOSET EDIT",
          pillText: `${city} · ${temp} · ${cond}`,
        }),
        left: 0,
        top: 0,
      },
      ...gridOverlays,
      {
        input: buildFooterSvg(input.swapOptions),
        left: 0,
        top: CARD_HEIGHT - 124,
      },
    ];

    const cardBuffer = await sharp({
      create: {
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        channels: 4,
        background: BG_COLOR,
      },
    })
      .composite(composites)
      .png({ compressionLevel: 6 })
      .toBuffer();

    const suffix = input.variantSuffix ? `-${input.variantSuffix}` : "";
    const key = `outfits/${input.userHash}/${input.outfitLogId}${suffix}.png`;
    const cardImageUrl = await this.storage.uploadCutout(cardBuffer, key);
    const renderMs = Math.max(1, Math.round(performance.now() - startedAt));

    return {
      cardImageUrl,
      cardBuffer,
      renderMs,
    };
  }

  async composeTripCapsuleCard(
    input: ComposeTripCapsuleCardInput,
  ): Promise<ComposeOutfitCardResult> {
    const startedAt = performance.now();
    const gridOverlays = await this.buildGarmentGridComposites(
      input.capsuleItems,
      CARD_HEIGHT - 146,
    );

    const composites: OverlayOptions[] = [
      {
        input: buildHeaderSvg({
          title: `${input.days}-Day ${input.city} Capsule`,
          badgeLabel: "TRIP PACKING EDIT",
          pillText: `${input.forecast.minTempC}°C–${input.forecast.maxTempC}°C · Rain risk ${input.forecast.maxPrecipProb}%`,
        }),
        left: 0,
        top: 0,
      },
      ...gridOverlays,
      {
        input: buildCapsuleFooterSvg(input.dailyOutfits, input.capsuleItems),
        left: 0,
        top: CARD_HEIGHT - 136,
      },
    ];

    const cardBuffer = await sharp({
      create: {
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        channels: 4,
        background: BG_COLOR,
      },
    })
      .composite(composites)
      .png({ compressionLevel: 6 })
      .toBuffer();

    const key = `capsules/${input.userHash}/${input.capsuleId}.png`;
    const cardImageUrl = await this.storage.uploadCutout(cardBuffer, key);
    const renderMs = Math.max(1, Math.round(performance.now() - startedAt));

    return {
      cardImageUrl,
      cardBuffer,
      renderMs,
    };
  }
}
