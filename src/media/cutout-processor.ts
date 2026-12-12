import sharp from "sharp";
import type {
  BackgroundRemover,
  Bbox,
  CutoutProcessor,
  CutoutResult,
  PixelCropBox,
  StorageProvider,
} from "../types/wardrobe.js";

/**
 * Convert a normalized [ymin, xmin, ymax, xmax] bounding box into clamped pixel
 * coordinates with optional padding around the garment.
 */
export function computeCropBox(
  imageWidth: number,
  imageHeight: number,
  bbox: Bbox,
  paddingRatio = 0.06,
): PixelCropBox {
  if (imageWidth <= 0 || imageHeight <= 0) {
    throw new Error(`Invalid image dimensions: ${imageWidth}x${imageHeight}`);
  }

  const [rawYmin, rawXmin, rawYmax, rawXmax] = bbox;
  const ymin = Math.max(0, Math.min(1, rawYmin));
  const xmin = Math.max(0, Math.min(1, rawXmin));
  const ymax = Math.max(0, Math.min(1, rawYmax));
  const xmax = Math.max(0, Math.min(1, rawXmax));

  const boxWidth = Math.max(1, (xmax - xmin) * imageWidth);
  const boxHeight = Math.max(1, (ymax - ymin) * imageHeight);
  const padX = boxWidth * Math.max(0, paddingRatio);
  const padY = boxHeight * Math.max(0, paddingRatio);

  const left = Math.max(0, Math.min(imageWidth - 1, Math.floor(xmin * imageWidth - padX)));
  const top = Math.max(0, Math.min(imageHeight - 1, Math.floor(ymin * imageHeight - padY)));

  const right = Math.min(imageWidth, Math.ceil(xmax * imageWidth + padX));
  const bottom = Math.min(imageHeight, Math.ceil(ymax * imageHeight + padY));

  const width = Math.max(1, Math.min(imageWidth - left, right - left));
  const height = Math.max(1, Math.min(imageHeight - top, bottom - top));

  return { left, top, width, height };
}

/**
 * Local sharp-based background remover fallback:
 * Samples the 4 corners of the cropped image; if they share a near-uniform backdrop,
 * keys out matching border-backdrop pixels into alpha transparency with soft edges.
 * Always outputs an RGBA PNG buffer.
 */
export class SharpFallbackBackgroundRemover implements BackgroundRemover {
  private readonly colorDistanceThreshold: number;

  constructor(colorDistanceThreshold = 34) {
    this.colorDistanceThreshold = colorDistanceThreshold;
  }

  async removeBackground(buffer: Buffer): Promise<Buffer> {
    const { data, info } = await sharp(buffer)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const { width, height, channels } = info;
    if (channels !== 4 || width < 2 || height < 2) {
      return sharp(buffer).ensureAlpha().png().toBuffer();
    }

    const pixelAt = (x: number, y: number): [number, number, number] => {
      const idx = (y * width + x) * 4;
      return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0];
    };

    const corners = [
      pixelAt(0, 0),
      pixelAt(width - 1, 0),
      pixelAt(0, height - 1),
      pixelAt(width - 1, height - 1),
    ];

    const avgCorner: [number, number, number] = [
      Math.round(corners.reduce((acc, c) => acc + c[0], 0) / 4),
      Math.round(corners.reduce((acc, c) => acc + c[1], 0) / 4),
      Math.round(corners.reduce((acc, c) => acc + c[2], 0) / 4),
    ];

    const colorDist = (a: [number, number, number], b: [number, number, number]): number =>
      Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

    const cornersUniform = corners.every(
      (c) => colorDist(c, avgCorner) <= this.colorDistanceThreshold,
    );

    if (!cornersUniform) {
      return sharp(data, { raw: { width, height, channels: 4 } })
        .png()
        .toBuffer();
    }

    const out = Buffer.from(data);
    const softBand = this.colorDistanceThreshold + 16;

    for (let i = 0; i < out.length; i += 4) {
      const rgb: [number, number, number] = [out[i] ?? 0, out[i + 1] ?? 0, out[i + 2] ?? 0];
      const dist = colorDist(rgb, avgCorner);
      if (dist <= this.colorDistanceThreshold) {
        out[i + 3] = 0;
      } else if (dist < softBand) {
        const ratio = (dist - this.colorDistanceThreshold) / (softBand - this.colorDistanceThreshold);
        out[i + 3] = Math.round((out[i + 3] ?? 255) * ratio);
      }
    }

    return sharp(out, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer();
  }
}

/**
 * Optional HTTP rembg / cutout service adapter with automatic sharp fallback.
 */
export class RembgHttpBackgroundRemover implements BackgroundRemover {
  private readonly endpointUrl: string;
  private readonly fallback: BackgroundRemover;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    endpointUrl: string;
    fallback?: BackgroundRemover;
    fetchImpl?: typeof fetch;
  }) {
    this.endpointUrl = options.endpointUrl;
    this.fallback = options.fallback ?? new SharpFallbackBackgroundRemover();
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async removeBackground(buffer: Buffer): Promise<Buffer> {
    try {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(buffer)], { type: "image/png" }), "crop.png");

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);

      try {
        const res = await this.fetchImpl(this.endpointUrl, {
          method: "POST",
          body: form,
          signal: controller.signal,
        });
        if (!res.ok) {
          return this.fallback.removeBackground(buffer);
        }
        const arr = await res.arrayBuffer();
        return await sharp(Buffer.from(arr)).ensureAlpha().png().toBuffer();
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return this.fallback.removeBackground(buffer);
    }
  }
}

export interface PreRotatedImage {
  data: Buffer;
  width: number;
  height: number;
}

export async function decodeUprightImage(imageBuffer: Buffer): Promise<PreRotatedImage> {
  const upright = await sharp(imageBuffer)
    .rotate()
    .toBuffer({ resolveWithObject: true });
  return {
    data: upright.data,
    width: upright.info.width,
    height: upright.info.height,
  };
}

export class SharpCutoutProcessor implements CutoutProcessor {
  private readonly storage: StorageProvider;
  private readonly backgroundRemover: BackgroundRemover;
  private readonly paddingRatio: number;
  private readonly maxCutoutEdgePx: number;

  constructor(options: {
    storage: StorageProvider;
    backgroundRemover?: BackgroundRemover;
    paddingRatio?: number;
    maxCutoutEdgePx?: number;
  }) {
    this.storage = options.storage;
    this.backgroundRemover =
      options.backgroundRemover ??
      (process.env.REMBG_API_URL
        ? new RembgHttpBackgroundRemover({ endpointUrl: process.env.REMBG_API_URL })
        : new SharpFallbackBackgroundRemover());
    this.paddingRatio = options.paddingRatio ?? 0.06;
    this.maxCutoutEdgePx = options.maxCutoutEdgePx ?? 600;
  }

  async processGarmentCutout(params: {
    imageBuffer: Buffer;
    bbox: Bbox;
    key: string;
    preRotated?: PreRotatedImage;
  }): Promise<CutoutResult> {
    const upright = params.preRotated ?? (await decodeUprightImage(params.imageBuffer));

    const cropBox = computeCropBox(
      upright.width,
      upright.height,
      params.bbox,
      this.paddingRatio,
    );

    const croppedPng = await sharp(upright.data)
      .extract(cropBox)
      .resize(this.maxCutoutEdgePx, this.maxCutoutEdgePx, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .ensureAlpha()
      .png({ compressionLevel: 6 })
      .toBuffer();

    const cutoutBuffer = await this.backgroundRemover.removeBackground(croppedPng);
    const pngKey = params.key.endsWith(".png") ? params.key : `${params.key}.png`;
    const cutoutUrl = await this.storage.uploadCutout(cutoutBuffer, pngKey);

    return {
      cutoutUrl,
      cutoutBuffer,
      cropBox,
    };
  }
}
