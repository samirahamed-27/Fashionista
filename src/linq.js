/**
 * Linq Partner API v3 webhook processor & safe reply sender.
 * Real iMessage replies stay OFF unless:
 *   1. LINQ_ENABLE_REAL_REPLIES === "true"
 *   2. LINQ_API_KEY is configured
 *   3. The sender has explicitly sent START in this chat
 */

export async function sendLinqReply({
  chatId,
  to,
  text,
  mediaUrls = [],
  hasStarted,
  enableRealReplies = process.env.LINQ_ENABLE_REAL_REPLIES === "true",
  apiKey = process.env.LINQ_API_KEY || "",
  fetchImpl = fetch,
}) {
  if (!enableRealReplies || !apiKey || !hasStarted) {
    return {
      sent: false,
      simulated: true,
      reason: !hasStarted
        ? "awaiting_user_START"
        : !enableRealReplies
          ? "real_replies_disabled"
          : "missing_linq_api_key",
      preview: text,
    };
  }

  const endpoint = chatId
    ? `https://api.linqapp.com/api/partner/v3/chats/${encodeURIComponent(chatId)}/messages`
    : "https://api.linqapp.com/api/partner/v3/messages";

  const parts = [
    ...mediaUrls.map((url) => ({ type: "media", url })),
    { type: "text", value: text },
  ];

  const body = chatId
    ? { message: { parts } }
    : { to: [to], message: { parts } };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { sent: false, simulated: false, status: res.status, error: "linq_api_error" };
    }

    const data = await res.json().catch(() => ({}));
    return { sent: true, simulated: false, messageId: data?.id || null };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Extract inbound message details from a Linq v3 webhook envelope.
 * Filters out outbound echoes (message.sent or sender_handle.is_me === true).
 */
export function parseInboundLinqEvent(payload) {
  if (!payload || payload.event_type !== "message.received") {
    return { ignore: true, reason: `ignored_event_${payload?.event_type || "unknown"}` };
  }

  const data = payload.data || {};
  if (data.is_from_me || data.sender_handle?.is_me) {
    return { ignore: true, reason: "outbound_echo" };
  }

  const parts = Array.isArray(data.parts) ? data.parts : [];
  const textParts = parts.filter((p) => p.type === "text" && p.value).map((p) => p.value);
  const attachments = parts.filter((p) => p.type === "media" || p.type === "attachment");

  const senderHandle = data.sender_handle?.handle || data.from || "unknown";
  const chatId = data.chat?.id || data.chat_id || senderHandle;

  return {
    ignore: false,
    eventId: payload.event_id || null,
    chatId,
    senderHandle,
    text: textParts.join(" ").trim(),
    attachments,
  };
}
