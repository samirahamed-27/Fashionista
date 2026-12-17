import http from "node:http";
import { fileURLToPath } from "node:url";
import { ClosetStore } from "./closet.js";
import { parseInboundLinqEvent, sendLinqReply } from "./linq.js";
import { hashPersonId, verifyLinqWebhook } from "./security.js";
import { TurnMirror } from "./turns.js";
import { renderCompanionPage } from "./ui.js";

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

export function createApp(config = {}) {
  const closet = new ClosetStore();
  const turns = new TurnMirror(5);
  const seenWebhookIds = new Set();

  const webhookSecret = config.webhookSecret ?? process.env.LINQ_WEBHOOK_SECRET ?? "";
  const apiKey = config.apiKey ?? process.env.LINQ_API_KEY ?? "";
  const phoneE164 = config.phoneE164 ?? process.env.LINQ_PHONE_E164 ?? "+15550100000";
  const enableRealReplies =
    config.enableRealReplies ?? process.env.LINQ_ENABLE_REAL_REPLIES === "true";
  const hashSecret = config.hashSecret ?? process.env.HASH_SECRET ?? "dev-local-hash-secret";
  const msProjectSlug = config.msProjectSlug ?? process.env.MS_PROJECT_SLUG ?? "fashionista";
  const msIngestKey = config.msIngestKey ?? process.env.MS_INGEST_KEY ?? "";
  const fetchImpl = config.fetchImpl ?? fetch;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/") {
      const html = renderCompanionPage({
        phoneE164,
        realRepliesEnabled: enableRealReplies,
        projectSlug: msProjectSlug,
      });
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        service: "fashionista",
        real_replies_enabled: enableRealReplies,
        has_webhook_secret: Boolean(webhookSecret),
        has_api_key: Boolean(apiKey),
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/turns") {
      const chatId = url.searchParams.get("chatId");
      const userId = chatId ? hashPersonId(chatId, hashSecret) : null;
      sendJson(res, 200, { turns: turns.list(userId) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/settings") {
      const chatId = url.searchParams.get("chatId") || "web_default";
      const userId = hashPersonId(chatId, hashSecret);
      sendJson(res, 200, { ok: true, settings: closet.getSettings(userId) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/settings") {
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        sendJson(res, 400, { error: "invalid_json" });
        return;
      }
      const chatId = String(body.chatId || "web_default");
      const userId = hashPersonId(chatId, hashSecret);
      const settings = closet.updateSettings(userId, body.settings || body);
      sendJson(res, 200, { ok: true, settings });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/profile") {
      const chatId = url.searchParams.get("chatId") || "web_default";
      const userId = hashPersonId(chatId, hashSecret);
      sendJson(res, 200, { ok: true, profile: closet.getProfile(userId) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/profile") {
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        sendJson(res, 400, { error: "invalid_json" });
        return;
      }
      const chatId = String(body.chatId || "web_default");
      const userId = hashPersonId(chatId, hashSecret);
      const profile = closet.updateProfile(userId, body.profile || body);
      sendJson(res, 200, { ok: true, profile });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/test-closet") {
      const chatId = url.searchParams.get("chatId") || "web_default";
      const userId = hashPersonId(chatId, hashSecret);
      sendJson(res, 200, {
        ok: true,
        enabled: closet.getTestClosetEnabled(userId),
        itemCount: closet.getOrCreateUser(userId).items.length,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/test-closet") {
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        sendJson(res, 400, { error: "invalid_json" });
        return;
      }
      const chatId = String(body.chatId || "web_default");
      const userId = hashPersonId(chatId, hashSecret);
      const result = closet.setTestClosetEnabled(userId, Boolean(body.enabled));
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/brain") {
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        sendJson(res, 400, { error: "invalid_json" });
        return;
      }

      const chatId = String(body.chatId || "web_default");
      const userId = hashPersonId(chatId, hashSecret);
      if (typeof body.useTestCloset === "boolean") {
        closet.setTestClosetEnabled(userId, body.useTestCloset);
      } else if (body.seedSamples) {
        closet.seedSampleCloset(userId);
      }

      const text = String(body.text || "");
      if (/^refresh$/i.test(text.trim())) {
        turns.clear(userId);
        closet.clearHistory(userId);
        sendJson(res, 200, {
          ok: true,
          userId,
          cleared: true,
          reply: "Messages cleared! Tell me where you're headed or ask any fashion question.",
          simulated: true,
        });
        return;
      }

      const attachments = Array.isArray(body.attachments) ? body.attachments : [];
      const imageDataUrl = typeof body.imageDataUrl === "string" ? body.imageDataUrl : "";
      const outcome = await closet.handleMessage({
        userId,
        text,
        attachments,
        imageDataUrl,
        settings: body.settings || null,
        profile: body.profile || null,
        imageAnalyzer: config.imageAnalyzer,
        outfitAnalyzer: config.outfitAnalyzer,
        outfitReviewer: config.outfitReviewer,
      });

      turns.record({ userId, role: "user", text: text || (imageDataUrl ? "[uploaded clothing photo]" : ""), channel: "web", simulated: true });
      turns.record({ userId, role: "assistant", text: outcome.reply, channel: "web", simulated: true });

      sendJson(res, 200, {
        ok: true,
        userId,
        reply: outcome.reply,
        settings: outcome.settings || null,
        profile: outcome.profile || null,
        openProfile: Boolean(outcome.openProfile),
        simulated: true,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/webhooks/linq") {
      const rawBody = await readBody(req);
      const verification = verifyLinqWebhook({
        secret: webhookSecret,
        rawBody,
        headers: req.headers,
        nowSeconds: config.nowSeconds?.(),
      });

      if (!verification.ok) {
        sendJson(res, 401, { ok: false, error: verification.reason });
        return;
      }

      let payload;
      try {
        payload = JSON.parse(rawBody || "{}");
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid_json" });
        return;
      }

      const dedupeKey = verification.msgId || payload.event_id;
      if (dedupeKey && seenWebhookIds.has(dedupeKey)) {
        sendJson(res, 200, { ok: true, duplicate: true });
        return;
      }
      if (dedupeKey) seenWebhookIds.add(dedupeKey);

      const parsed = parseInboundLinqEvent(payload);
      if (parsed.ignore) {
        sendJson(res, 200, { ok: true, ignored: true, reason: parsed.reason });
        return;
      }

      // Isolate closet per hashed sender + chat
      const userId = hashPersonId(`${parsed.senderHandle}:${parsed.chatId}`, hashSecret);

      if (msIngestKey) {
        const senderHash = hashPersonId(parsed.senderHandle, hashSecret);
        fetchImpl("https://app.merryshipmas.com/api/v1/public/users", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-MS-Ingest-Key": msIngestKey,
          },
          body: JSON.stringify({
            project_id: msProjectSlug,
            channel: "linq",
            hashed_person_id: senderHash,
          }),
          signal: AbortSignal.timeout(3000),
        }).catch(() => {});
      }

      const outcome = await closet.handleMessage({
        userId,
        text: parsed.text,
        attachments: parsed.attachments,
      });

      const hasStarted = closet.hasStarted(userId);
      const sendResult = await sendLinqReply({
        chatId: parsed.chatId,
        to: parsed.senderHandle,
        text: outcome.reply,
        hasStarted,
        enableRealReplies,
        apiKey,
        fetchImpl,
      });

      turns.record({
        userId,
        role: "user",
        text: parsed.text || "[photo attachment]",
        channel: "linq",
        simulated: sendResult.simulated,
      });
      turns.record({
        userId,
        role: "assistant",
        text: outcome.reply,
        channel: "linq",
        simulated: sendResult.simulated,
      });

      sendJson(res, 200, {
        ok: true,
        userId,
        reply: outcome.reply,
        delivery: sendResult,
      });
      return;
    }

    sendJson(res, 404, { error: "not_found" });
  });

  return { server, closet, turns };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createApp();
  server.listen(port, () => {
    console.log(`Fashionista listening on http://localhost:${port}`);
  });
}
