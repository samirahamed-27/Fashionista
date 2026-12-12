import crypto from "node:crypto";
import {
  GARMENT_CATEGORIES,
  UserHashSchema,
  type ClosetItemRecord,
  type ClosetRepository,
  type GarmentCategory,
  type ProClosetAudit,
} from "../types/wardrobe.js";

export interface StripeCheckoutResult {
  enabled: boolean;
  reason?: string;
  sessionId?: string;
  checkoutUrl?: string;
  amountCents?: number;
}

export interface StripeWebhookVerification {
  ok: boolean;
  reason?: string;
  timestamp?: number;
}

/**
 * Verify Stripe `Stripe-Signature` header (`t=...,v1=...`) with timing-safe HMAC-SHA256
 * and a 300-second replay window.
 */
export function verifyStripeWebhookSignature(params: {
  secret: string;
  rawBody: string;
  signatureHeader: string | undefined;
  nowSeconds?: number;
  maxAgeSeconds?: number;
}): StripeWebhookVerification {
  if (!params.secret) {
    return { ok: false, reason: "missing_stripe_webhook_secret" };
  }
  if (!params.signatureHeader) {
    return { ok: false, reason: "missing_stripe_signature" };
  }

  const parts = params.signatureHeader.split(",").map((p) => p.trim());
  let timestampStr: string | null = null;
  const signatures: string[] = [];

  for (const part of parts) {
    const [k, v] = part.split("=", 2);
    if (k === "t" && v) timestampStr = v;
    if (k === "v1" && v) signatures.push(v);
  }

  if (!timestampStr || signatures.length === 0) {
    return { ok: false, reason: "malformed_stripe_signature" };
  }

  const ts = Number(timestampStr);
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxAge = params.maxAgeSeconds ?? 300;

  if (!Number.isFinite(ts) || Math.abs(now - ts) > maxAge) {
    return { ok: false, reason: "timestamp_out_of_window" };
  }

  const signedPayload = `${timestampStr}.${params.rawBody}`;
  const expectedHex = crypto
    .createHmac("sha256", params.secret)
    .update(signedPayload)
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  const valid = signatures.some((sig) => {
    try {
      const providedBuf = Buffer.from(sig, "hex");
      return (
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(expectedBuf, providedBuf)
      );
    } catch {
      return false;
    }
  });

  return valid
    ? { ok: true, timestamp: ts }
    : { ok: false, reason: "invalid_stripe_signature" };
}

export function buildProClosetAudit(items: ClosetItemRecord[]): ProClosetAudit {
  const byCategory: Record<GarmentCategory, number> = {
    top: 0,
    bottom: 0,
    shoes: 0,
    outerwear: 0,
    dress: 0,
    accessory: 0,
  };
  const formalitySpread: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const weatherSet = new Set<string>();

  for (const item of items) {
    byCategory[item.category] += 1;
    formalitySpread[item.formality] = (formalitySpread[item.formality] ?? 0) + 1;
    for (const tag of item.weatherTags) {
      weatherSet.add(tag.toLowerCase());
    }
  }

  const topGaps: string[] = [];
  if (byCategory.outerwear === 0) {
    topGaps.push("Add 1 versatile blazer or weather-resistant jacket for layering.");
  }
  if (byCategory.bottom < 2) {
    topGaps.push("Add a second bottom (dark denim or tailored chinos) for 2x outfit combinations.");
  }
  if (byCategory.shoes < 2) {
    topGaps.push("Pair casual sneakers with 1 dressier shoe (loafers or boots) to cover day-to-night.");
  }
  if (!weatherSet.has("rain") && !weatherSet.has("cold")) {
    topGaps.push("Include at least 1 rain/cold layer for unpredictable forecasts.");
  }
  if (topGaps.length === 0) {
    topGaps.push("Strong core coverage across categories—consider a statement accessory or textured knit.");
  }

  for (const cat of GARMENT_CATEGORIES) {
    byCategory[cat] = byCategory[cat] ?? 0;
  }

  return {
    totalItems: items.length,
    byCategory,
    formalitySpread,
    weatherCoverage: [...weatherSet].sort(),
    topGaps,
  };
}

export class StripePassService {
  private readonly secretKey: string | null;
  private readonly webhookSecret: string | null;
  private readonly appUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly nowSeconds: () => number;

  constructor(options?: {
    secretKey?: string;
    webhookSecret?: string;
    appUrl?: string;
    fetchImpl?: typeof fetch;
    nowSeconds?: () => number;
  }) {
    const rawSecret = (options?.secretKey ?? process.env.STRIPE_SECRET_KEY ?? "").trim();
    const rawWebhook = (
      options?.webhookSecret ??
      process.env.STRIPE_WEBHOOK_SECRET ??
      ""
    ).trim();
    this.secretKey = rawSecret || null;
    this.webhookSecret = rawWebhook || null;
    this.appUrl = (
      options?.appUrl ??
      process.env.NEXT_PUBLIC_APP_URL ??
      "http://localhost:3000"
    ).replace(/\/+$/, "");
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.nowSeconds = options?.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  isCheckoutEnabled(): boolean {
    return Boolean(this.secretKey);
  }

  async createOneDollarCheckoutSession(params: {
    userHash: string;
    appUrlOverride?: string;
  }): Promise<StripeCheckoutResult> {
    if (!this.secretKey) {
      return {
        enabled: false,
        reason: "stripe_not_configured",
      };
    }

    const userHash = UserHashSchema.parse(params.userHash);
    const baseUrl = (params.appUrlOverride || this.appUrl).replace(/\/+$/, "");

    const body = new URLSearchParams({
      mode: "payment",
      success_url: `${baseUrl}/?pro_pass=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/?pro_pass=cancelled`,
      client_reference_id: userHash,
      "metadata[user_hash]": userHash,
      "metadata[pass_type]": "pro_closet_audit_tip",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": "100",
      "line_items[0][price_data][product_data][name]":
        "Fashionista Pro Closet Audit & Tip Pass",
      "line_items[0][price_data][product_data][description]":
        "Optional $1 pass unlocking Full Closet Gap & Capsule Audit breakdown.",
    });

    const res = await this.fetchImpl("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Stripe checkout session creation failed (${res.status}): ${errText}`);
    }

    const data = (await res.json()) as {
      id?: string;
      url?: string;
      amount_total?: number;
    };

    if (!data.id || !data.url) {
      throw new Error("Stripe checkout response missing session id or url");
    }

    return {
      enabled: true,
      sessionId: data.id,
      checkoutUrl: data.url,
      amountCents: data.amount_total ?? 100,
    };
  }

  async handleWebhook(params: {
    rawBody: string;
    signatureHeader: string | undefined;
    closetRepository: ClosetRepository;
  }): Promise<{
    ok: boolean;
    status: number;
    error?: string;
    recorded?: boolean;
    userHash?: string;
  }> {
    if (!this.webhookSecret) {
      return {
        ok: false,
        status: 503,
        error: "stripe_webhook_not_configured",
      };
    }

    const verification = verifyStripeWebhookSignature({
      secret: this.webhookSecret,
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
      nowSeconds: this.nowSeconds(),
    });

    if (!verification.ok) {
      return {
        ok: false,
        status: 401,
        error: verification.reason,
      };
    }

    let event: {
      type?: string;
      data?: {
        object?: {
          id?: string;
          amount_total?: number;
          client_reference_id?: string;
          metadata?: Record<string, string>;
        };
      };
    };

    try {
      event = JSON.parse(params.rawBody);
    } catch {
      return { ok: false, status: 400, error: "invalid_json" };
    }

    if (event.type !== "checkout.session.completed") {
      return { ok: true, status: 200, recorded: false };
    }

    const session = event.data?.object;
    const rawHash =
      session?.metadata?.user_hash || session?.client_reference_id || "";
    const parsedHash = UserHashSchema.safeParse(rawHash);
    if (!parsedHash.success || !session?.id) {
      return { ok: false, status: 400, error: "missing_user_hash_or_session_id" };
    }

    await params.closetRepository.recordProPass({
      userHash: parsedHash.data,
      stripeSessionId: session.id,
      amountCents: session.amount_total ?? 100,
    });

    return {
      ok: true,
      status: 200,
      recorded: true,
      userHash: parsedHash.data,
    };
  }
}
