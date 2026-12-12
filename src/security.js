import crypto from "node:crypto";

/**
 * Hash a raw sender handle (phone/email) into a non-reversible user ID: u_<24 hex>.
 */
export function hashPersonId(rawHandle, secret = process.env.HASH_SECRET || "dev-local-hash-secret") {
  const normalized = String(rawHandle || "anonymous").trim().toLowerCase();
  const digest = crypto.createHmac("sha256", secret).update(normalized).digest("hex");
  return `u_${digest.slice(0, 24)}`;
}

/**
 * Redact phone numbers and email addresses before storing or returning public turns/logs.
 */
export function redactPii(text) {
  if (!text) return "";
  return String(text)
    // Redact email addresses
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email-redacted]")
    // Redact E.164 and common phone number formats (7+ digits with optional +, spaces, dashes, parens)
    .replace(/(?:\+?\d[\d\s().-]{6,}\d)/g, "[phone-redacted]");
}

/**
 * Verify a Linq Standard Webhooks request using HMAC-SHA256 and a 300-second replay guard.
 */
export function verifyLinqWebhook({
  secret,
  rawBody,
  headers,
  nowSeconds = Math.floor(Date.now() / 1000),
  maxAgeSeconds = 300,
}) {
  if (!secret) {
    return { ok: false, reason: "missing_webhook_secret" };
  }

  const msgId = headers["webhook-id"] || headers["Webhook-Id"];
  const timestamp = headers["webhook-timestamp"] || headers["Webhook-Timestamp"];
  const signature = headers["webhook-signature"] || headers["Webhook-Signature"];

  if (!msgId || !timestamp || !signature) {
    return { ok: false, reason: "missing_webhook_headers" };
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(nowSeconds - tsNum) > maxAgeSeconds) {
    return { ok: false, reason: "timestamp_out_of_window" };
  }

  const secretStr = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const keyBytes = Buffer.from(secretStr, "base64");
  const signedContent = `${msgId}.${timestamp}.${rawBody}`;
  const expected = crypto.createHmac("sha256", keyBytes).update(signedContent).digest("base64");
  const expectedBuf = Buffer.from(expected, "base64");

  const valid = String(signature)
    .split(" ")
    .some((sig) => {
      if (!sig.startsWith("v1,")) return false;
      try {
        const providedBuf = Buffer.from(sig.slice(3), "base64");
        return (
          providedBuf.length === expectedBuf.length &&
          crypto.timingSafeEqual(expectedBuf, providedBuf)
        );
      } catch {
        return false;
      }
    });

  return valid ? { ok: true, msgId } : { ok: false, reason: "invalid_signature" };
}
