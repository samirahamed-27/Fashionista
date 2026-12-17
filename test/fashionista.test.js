import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createApp } from "../src/server.js";
import { fetchWebOutfitInspoWithLuxor, isWebInspoQuery } from "../src/luxor.js";
import { buildFashionTheoryPrompt, getBodyProportionGuidance } from "../src/fashion-theory.js";

const TEST_SECRET = "whsec_" + Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");

function signWebhook(secret, msgId, timestamp, rawBody) {
  const keyBytes = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const sig = crypto
    .createHmac("sha256", keyBytes)
    .update(`${msgId}.${timestamp}.${rawBody}`)
    .digest("base64");
  return `v1,${sig}`;
}

function makeLinqEvent({ eventId = "evt_1", eventType = "message.received", chatId = "chat_a", handle = "+14155550101", text = "START", isMe = false }) {
  return JSON.stringify({
    api_version: "v3",
    webhook_version: "2026-02-03",
    event_type: eventType,
    event_id: eventId,
    data: {
      chat: { id: chatId },
      sender_handle: { handle, is_me: isMe },
      parts: [{ type: "text", value: text }],
    },
  });
}

async function withServer(config, fn) {
  const { server } = createApp(config);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("Fashionista iMessage Stylist", () => {
  it("handles a realistic closet + occasion + follow-up conversation", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "user_alice_chat";

      let res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "START" }),
      });
      let data = await res.json();
      assert.match(data.reply, /Welcome to Fashionista/i);

      for (const item of [
        "photo: white linen shirt",
        "photo: dark chinos",
        "photo: navy blazer",
        "photo: brown suede loafers",
      ]) {
        res = await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId, text: item }),
        });
        data = await res.json();
        assert.match(data.reply, /Saved/i);
      }

      res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "date night" }),
      });
      data = await res.json();
      assert.match(data.reply, /white linen shirt/i);
      assert.match(data.reply, /dark chinos/i);

      // Follow-up: warmer
      res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "something warmer" }),
      });
      data = await res.json();
      assert.match(data.reply, /warmer layer/i);
      assert.match(data.reply, /navy blazer/i);
    });
  });

  it("handles failure case when closet lacks items for the requested occasion", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "user_empty_ski";
      await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "photo: white t-shirt" }),
      });

      const res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "ski trip" }),
      });
      const data = await res.json();
      assert.match(data.reply, /none fit a ski trip/i);
      assert.match(data.reply, /avoid guessing clothes you do not own/i);
    });
  });

  it("isolates private closets between separate chats", async () => {
    await withServer({}, async (baseUrl) => {
      await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: "chat_alpha", text: "photo: red silk dress" }),
      });

      const res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: "chat_beta", text: "date night" }),
      });
      const data = await res.json();
      assert.doesNotMatch(data.reply, /red silk dress/i);
      assert.match(data.reply, /private closet is empty/i);
    });
  });

  it("verifies Linq webhooks, blocks replay/bad signatures, deduplicates deliveries, and mocks replies", async () => {
    const now = 1700000000;
    const mockCalls = [];
    const mockFetch = async (url, opts) => {
      mockCalls.push({ url, opts });
      return new Response(JSON.stringify({ id: "msg_mock_1" }), { status: 200 });
    };

    await withServer(
      {
        webhookSecret: TEST_SECRET,
        apiKey: "linq_test_key",
        enableRealReplies: true,
        nowSeconds: () => now,
        fetchImpl: mockFetch,
      },
      async (baseUrl) => {
        const rawBody = makeLinqEvent({ eventId: "evt_dup_1", text: "START" });
        const msgId = "msg_dup_1";
        const sig = signWebhook(TEST_SECRET, msgId, String(now), rawBody);

        // 1. Valid webhook triggers mock Linq reply after START
        const r1 = await fetch(`${baseUrl}/api/webhooks/linq`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "webhook-id": msgId,
            "webhook-timestamp": String(now),
            "webhook-signature": sig,
          },
          body: rawBody,
        });
        const d1 = await r1.json();
        assert.equal(r1.status, 200);
        assert.equal(d1.delivery.sent, true);
        assert.equal(mockCalls.length, 1);

        // 2. Duplicate delivery is ignored
        const r2 = await fetch(`${baseUrl}/api/webhooks/linq`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "webhook-id": msgId,
            "webhook-timestamp": String(now),
            "webhook-signature": sig,
          },
          body: rawBody,
        });
        const d2 = await r2.json();
        assert.equal(r2.status, 200);
        assert.equal(d2.duplicate, true);
        assert.equal(mockCalls.length, 1);

        // 3. Stale timestamp (>300s) rejected
        const staleTs = String(now - 301);
        const staleSig = signWebhook(TEST_SECRET, "msg_stale", staleTs, rawBody);
        const r3 = await fetch(`${baseUrl}/api/webhooks/linq`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "webhook-id": "msg_stale",
            "webhook-timestamp": staleTs,
            "webhook-signature": staleSig,
          },
          body: rawBody,
        });
        assert.equal(r3.status, 401);

        // 4. Outbound echo ignored
        const echoBody = makeLinqEvent({ eventId: "evt_echo", isMe: true, text: "Welcome" });
        const echoSig = signWebhook(TEST_SECRET, "msg_echo", String(now), echoBody);
        const r4 = await fetch(`${baseUrl}/api/webhooks/linq`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "webhook-id": "msg_echo",
            "webhook-timestamp": String(now),
            "webhook-signature": echoSig,
          },
          body: echoBody,
        });
        const d4 = await r4.json();
        assert.equal(d4.ignored, true);
        assert.equal(d4.reason, "outbound_echo");
      }
    );
  });

  it("keeps real replies off until START and exposes health, companion page, and redacted turns", async () => {
    const now = 1700000000;
    const mockCalls = [];
    await withServer(
      {
        webhookSecret: TEST_SECRET,
        apiKey: "linq_test_key",
        enableRealReplies: true,
        nowSeconds: () => now,
        fetchImpl: async (url) => {
          mockCalls.push(url);
          return new Response("{}", { status: 200 });
        },
      },
      async (baseUrl) => {
        // Message without START -> real reply stays OFF
        const rawBody = makeLinqEvent({
          eventId: "evt_no_start",
          chatId: "chat_no_start",
          handle: "+14155559999",
          text: "Call me at +1 415-555-9999 or user@example.com",
        });
        const sig = signWebhook(TEST_SECRET, "msg_no_start", String(now), rawBody);
        const whRes = await fetch(`${baseUrl}/api/webhooks/linq`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "webhook-id": "msg_no_start",
            "webhook-timestamp": String(now),
            "webhook-signature": sig,
          },
          body: rawBody,
        });
        const whData = await whRes.json();
        assert.equal(whData.delivery.simulated, true);
        assert.equal(whData.delivery.reason, "awaiting_user_START");
        assert.equal(mockCalls.length, 0);

        // /api/turns redacts phone and email
        const turnsRes = await fetch(`${baseUrl}/api/turns`);
        const turnsData = await turnsRes.json();
        assert.ok(turnsData.turns.length <= 5);
        const joined = JSON.stringify(turnsData.turns);
        assert.doesNotMatch(joined, /415-555-9999/);
        assert.doesNotMatch(joined, /user@example\.com/);
        assert.match(joined, /\[phone-redacted\]/);
        assert.match(joined, /\[email-redacted\]/);

        // /api/health and /
        const health = await fetch(`${baseUrl}/api/health`);
        assert.equal(health.status, 200);
        const page = await fetch(`${baseUrl}/`);
        const html = await page.text();
        assert.equal(page.status, 200);
        assert.match(html, /sms:\+15550100000\?&body=START/);
        assert.match(html, /id="theme-toggle"/);
        assert.match(html, /html\[data-theme="bw"\]/);
        assert.match(html, /function toggleBwTheme\(/);
        for (const match of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
          assert.doesNotThrow(() => new Function(match[1]));
        }
      }
    );
  });

  it("suggests multiple outfit options with human-style reasoning", async () => {
    await withServer({}, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: "multi_option_user",
          text: "date night",
          seedSamples: true,
        }),
      });
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.match(data.reply, /Option 1/i);
      assert.match(data.reply, /Option 2/i);
      assert.match(data.reply, /Why I picked this:/i);
      assert.match(data.reply, /^Top:/m);
      assert.match(data.reply, /^Bottom:/m);
      assert.match(data.reply, /^Shoes:/m);
    });
  });

  it("understands free-form occasions with typos and general fashion questions", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "freeform_user";

      // 1. Typo in free-form occasion
      let res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId,
          text: "friends burthday",
          seedSamples: true,
        }),
      });
      let data = await res.json();
      assert.equal(data.ok, true);
      assert.match(data.reply, /friends burthday/i);
      assert.match(data.reply, /Option 1/i);
      assert.match(data.reply, /Why I picked this:/i);

      // 2. General fashion question (color pairing)
      res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId,
          text: "what colors go with navy?",
          seedSamples: true,
        }),
      });
      data = await res.json();
      assert.equal(data.ok, true);
      assert.match(data.reply, /navy/i);
      assert.match(data.reply, /white|olive|brown/i);

      // 3. Item-specific styling question
      res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId,
          text: "how should I style my navy blazer?",
          seedSamples: true,
        }),
      });
      data = await res.json();
      assert.equal(data.ok, true);
      assert.match(data.reply, /navy tailored blazer/i);
    });
  });

  it("isolates web turns per chatId so other visitors cannot see your clothes or logs", async () => {
    await withServer({}, async (baseUrl) => {
      await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: "mac_friend", text: "photo: secret emerald jacket" }),
      });

      const ownRes = await fetch(`${baseUrl}/api/turns?chatId=mac_friend`);
      const ownData = await ownRes.json();
      assert.match(JSON.stringify(ownData.turns), /secret emerald jacket/i);

      const otherRes = await fetch(`${baseUrl}/api/turns?chatId=mac_mine`);
      const otherData = await otherRes.json();
      assert.equal(otherData.turns.length, 0);

      const publicRes = await fetch(`${baseUrl}/api/turns`);
      const publicData = await publicRes.json();
      assert.doesNotMatch(JSON.stringify(publicData.turns), /secret emerald jacket/i);
    });
  });

  it("clears user messages when refresh command is sent", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "refresh_user";

      await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "date night", seedSamples: true }),
      });

      let turnsRes = await fetch(`${baseUrl}/api/turns?chatId=${encodeURIComponent(chatId)}`);
      let turnsData = await turnsRes.json();
      assert.ok(turnsData.turns.length > 0);

      const refreshRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "refresh" }),
      });
      const refreshData = await refreshRes.json();
      assert.equal(refreshData.ok, true);
      assert.equal(refreshData.cleared, true);

      turnsRes = await fetch(`${baseUrl}/api/turns?chatId=${encodeURIComponent(chatId)}`);
      turnsData = await turnsRes.json();
      assert.equal(turnsData.turns.length, 0);
    });
  });

  it("hides developer .env hints and keeps categories and outfit options distinct", async () => {
    await withServer({}, async (baseUrl) => {
      const page = await fetch(`${baseUrl}/`);
      const html = await page.text();
      assert.doesNotMatch(html, /LINQ_PHONE_E164/i);
      assert.doesNotMatch(html, /\.env/i);

      const res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: "variety_user", text: "date night", seedSamples: true }),
      });
      const data = await res.json();
      assert.match(data.reply, /Option 1/i);
      assert.match(data.reply, /Option 2/i);
      assert.doesNotMatch(data.reply, /Outerwear:.*button-down shirt/i);

      const warmRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: "variety_user", text: "warmer", seedSamples: true }),
      });
      const warmData = await warmRes.json();
      assert.match(warmData.reply, /warmer layer/i);
      assert.match(warmData.reply, /sweater|blazer/i);
    });
  });

  it("tags color, accessory, overshirt, supports grouped closet/remove and cooler/dressier follow-ups", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "tagger_user";

      let res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "photo: olive overshirt" }),
      });
      let data = await res.json();
      assert.match(data.reply, /\(outerwear, olive,/i);

      res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "photo: brown leather belt" }),
      });
      data = await res.json();
      assert.match(data.reply, /\(accessory, brown,/i);

      res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "closet" }),
      });
      data = await res.json();
      assert.match(data.reply, /Outerwear:/);
      assert.match(data.reply, /Accessory:/);

      res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "remove: leather belt" }),
      });
      data = await res.json();
      assert.match(data.reply, /Removed "brown leather belt"/i);

      const followupChat = "followup_user";
      await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: followupChat, text: "date night", seedSamples: true }),
      });

      const coolRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: followupChat, text: "something cooler" }),
      });
      const coolData = await coolRes.json();
      assert.match(coolData.reply, /lighter and cooler/i);

      const dressyRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: followupChat, text: "make it dressier" }),
      });
      const dressyData = await dressyRes.json();
      assert.match(dressyData.reply, /dress it up/i);
    });
  });

  it("saves per-user stylist settings (personality, humor, seriousness) and applies tone", async () => {
    await withServer({}, async (baseUrl) => {
      const saveRes = await fetch(`${baseUrl}/api/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: "styled_user",
          settings: { personality: "editor", humor: "high", seriousness: "strict" },
        }),
      });
      const saved = await saveRes.json();
      assert.equal(saved.ok, true);
      assert.equal(saved.settings.personality, "editor");
      assert.equal(saved.settings.humor, "high");
      assert.equal(saved.settings.seriousness, "strict");

      // Another user's settings remain at defaults
      const otherRes = await fetch(`${baseUrl}/api/settings?chatId=other_user`);
      const otherData = await otherRes.json();
      assert.equal(otherData.settings.personality, "bestie");

      const replyRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: "styled_user", text: "date night", seedSamples: true }),
      });
      const replyData = await replyRes.json();
      assert.match(replyData.reply, /Editorial edit:/i);
      assert.match(replyData.reply, /Stick strictly to these exact proportions/i);
    });
  });

  it("supports help and changing settings directly in chat", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "chat_cmd_user";

      const helpRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "help" }),
      });
      const helpData = await helpRes.json();
      assert.match(helpData.reply, /commands you can use in chat/i);
      assert.match(helpData.reply, /personality:/i);

      const setRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "personality: hype" }),
      });
      const setData = await setRes.json();
      assert.equal(setData.settings.personality, "hype");
      assert.match(setData.reply, /Updated personality to "hype"/i);

      const listRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "settings" }),
      });
      const listData = await listRes.json();
      assert.match(listData.reply, /Personality: hype/i);
    });
  });

  it("recreates Pinterest-style vibes and inspo from the user's own closet", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "inspo_user";

      const vibeRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "vibe: old money", seedSamples: true }),
      });
      const vibeData = await vibeRes.json();
      assert.equal(vibeData.ok, true);
      assert.match(vibeData.reply, /Old Money/i);
      assert.match(vibeData.reply, /Navy tailored blazer/i);
      assert.match(vibeData.reply, /Brown suede loafers/i);

      const helpRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "help" }),
      });
      const helpData = await helpRes.json();
      assert.match(helpData.reply, /vibe:/i);
      assert.match(helpData.reply, /inspo:/i);
    });
  });

  it("runs web outfit inspo queries inside Luxor sandbox and tears down cleanly", async () => {
    assert.equal(isWebInspoQuery("vibe: old money"), true);
    assert.equal(isWebInspoQuery("date night"), false);

    let closed = false;
    let ranCmd = "";
    const result = await fetchWebOutfitInspoWithLuxor({
      query: "vibe: old money",
      apiKey: "lx_test_key",
      sandboxFactory: () => ({
        async create() {
          return {
            id: "sb_mock_1",
            async run(cmd) {
              ranCmd = cmd.join(" ");
              return {
                exitCode: 0,
                stdout: JSON.stringify(["Pair a navy blazer with crisp linen and suede loafers."]),
              };
            },
            async close() {
              closed = true;
            },
          };
        },
      }),
    });

    assert.equal(result.ok, true);
    assert.equal(result.sandboxId, "sb_mock_1");
    assert.equal(result.snippets.length, 1);
    assert.match(ranCmd, /python3/);
    assert.equal(closed, true);
  });

  it("saves per-user style & body profile via API and chat command and personalizes outfits", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "profile_user";

      // 1. Set profile via chat command
      const setRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId,
          seedSamples: true,
          text: "profile: gender=male, age=24, height=5'10, weight=72kg, body=athletic, usual=streetwear, goal=smart casual, details=belly is big but hands are skinny",
        }),
      });
      const setData = await setRes.json();
      assert.equal(setData.ok, true);
      assert.equal(setData.profile.gender, "male");
      assert.equal(setData.profile.age, "24");
      assert.equal(setData.profile.height, "5'10");
      assert.equal(setData.profile.weight, "72kg");
      assert.equal(setData.profile.bodyType, "athletic");
      assert.equal(setData.profile.usualClothing, "streetwear");
      assert.equal(setData.profile.styleGoal, "smart casual");
      assert.equal(setData.profile.detailedBodyType, "belly is big but hands are skinny");

      // 2. Other user's profile remains empty
      const otherRes = await fetch(`${baseUrl}/api/profile?chatId=stranger_user`);
      const otherData = await otherRes.json();
      assert.equal(otherData.profile.gender, "");

      // 3. View profile via "profile" command
      const viewRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "profile" }),
      });
      const viewData = await viewRes.json();
      assert.equal(viewData.openProfile, true);
      assert.match(viewData.reply, /belly is big but hands are skinny/i);

      // 4. Outfit recommendation reflects personalization
      const recRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "date night" }),
      });
      const recData = await recRes.json();
      assert.equal(recData.ok, true);
      assert.ok(recData.reply.length > 40);

      // 5. Natural paragraph & short multi-line profile inputs work without formatted syntax
      const paraChat = "natural_para_user";
      const paraRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: paraChat,
          text: "I am a 27 year old male 5'8 in height and am 75kgs, my body type is skinny fat, my belly is pretty big with short shoulders, slim hands, i usually wear fitting cloths and mostly shirts, i want to change my style to complement my body so i dont look fat and that my style is more trendy",
        }),
      });
      const paraData = await paraRes.json();
      assert.equal(paraData.ok, true);
      assert.match(paraData.profile.gender, /male/i);
      assert.equal(paraData.profile.age, "27");
      assert.equal(paraData.profile.height, "5'8");
      assert.match(paraData.profile.weight, /75kg/i);
      assert.match(paraData.profile.bodyType, /skinny fat/i);
      assert.match(paraData.profile.detailedBodyType, /belly/i);

      const shortChat = "short_notes_user";
      const shortRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: shortChat,
          text: "male, 27 year old\n5'11 75kg\nskinny fat",
        }),
      });
      const shortData = await shortRes.json();
      assert.equal(shortData.ok, true);
      assert.match(shortData.profile.gender, /male/i);
      assert.equal(shortData.profile.age, "27");
      assert.equal(shortData.profile.height, "5'11");
      assert.match(shortData.profile.weight, /75kg/i);
      assert.match(shortData.profile.bodyType, /skinny fat/i);
    });
  });

  it("classifies stockings as legwear (not top), supports expanded categories, and fetches Pinterest + IG inspo", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "legwear_user";

      const res1 = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "photo: black full length stockings" }),
      });
      const d1 = await res1.json();
      assert.match(d1.reply, /\(legwear,/i);
      assert.doesNotMatch(d1.reply, /\(top,/i);

      for (const item of [
        "photo: black baby tee",
        "photo: pleated mini skirt",
        "photo: leather bomber jacket",
        "photo: black mary janes",
      ]) {
        await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId, text: item }),
        });
      }

      const closetRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "closet" }),
      });
      const closetData = await closetRes.json();
      assert.match(closetData.reply, /Legwear \(Bottom Layer\):/i);
      assert.match(closetData.reply, /black full length stockings/i);

      const recRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "date night" }),
      });
      const recData = await recRes.json();
      assert.match(recData.reply, /black full length stockings/i);
    });

    const luxorRes = await fetchWebOutfitInspoWithLuxor({
      query: "instagram reels #ootd",
      apiKey: "lx_test_key",
      sandboxFactory: () => ({
        async create() {
          return {
            id: "sb_ig_pin",
            async run() {
              return {
                exitCode: 0,
                stdout: JSON.stringify({
                  pinterest: ["Pinterest layered skirt over baggy jeans inspo"],
                  instagram: ["IG Reel #OOTD #GenZFashion sheer stockings + mini skirt"],
                }),
              };
            },
            async close() {},
          };
        },
      }),
    });
    assert.equal(luxorRes.ok, true);
    assert.equal(luxorRes.pinterest.length, 1);
    assert.equal(luxorRes.instagram.length, 1);
    assert.equal(luxorRes.snippets.length, 2);
  });

  it("analyzes uploaded photo data URLs and asks user for category when AI is unsure", async () => {
    let callCount = 0;
    const mockAnalyzer = async () => {
      callCount += 1;
      if (callCount === 1) {
        return { label: "Cropped charcoal knit vest", category: "top", color: "charcoal", tags: ["smart"], confident: true };
      }
      return { label: "Mystery metallic harness wrap", category: "unsure", color: "silver", tags: ["casual"], confident: false };
    };

    await withServer({ imageAnalyzer: mockAnalyzer }, async (baseUrl) => {
      const chatId = "photo_upload_user";
      const fakeDataUrl = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/";

      // 1. Confident upload -> saved directly
      const r1 = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "", imageDataUrl: fakeDataUrl }),
      });
      const d1 = await r1.json();
      assert.equal(d1.ok, true);
      assert.match(d1.reply, /Cropped charcoal knit vest/i);
      assert.match(d1.reply, /\(top,/i);

      // 2. Unsure upload -> asks user which category
      const r2 = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "", imageDataUrl: fakeDataUrl }),
      });
      const d2 = await r2.json();
      assert.equal(d2.ok, true);
      assert.match(d2.reply, /Which category should I put it under/i);

      // 3. User replies with category -> saved under that category
      const r3 = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "accessory" }),
      });
      const d3 = await r3.json();
      assert.equal(d3.ok, true);
      assert.match(d3.reply, /Mystery metallic harness wrap/i);
      assert.match(d3.reply, /Accessory/i);
    });
  });

  it("classifies full wardrobe taxonomy (bags, legwear, accessories, shoes) and applies fashion theory", async () => {
    const tips = getBodyProportionGuidance({
      bodyType: "skinny fat",
      detailedBodyType: "big belly, short shoulders, slim arms",
    });
    assert.ok(tips.length >= 2);
    const theoryPrompt = buildFashionTheoryPrompt({ bodyType: "skinny fat" });
    assert.match(theoryPrompt, /60-30-10/i);
    assert.match(theoryPrompt, /RULE OF THIRDS/i);
    assert.match(theoryPrompt, /SANDWICH METHOD/i);
    assert.match(theoryPrompt, /TEXTURE THEORY/i);

    await withServer({}, async (baseUrl) => {
      const chatId = "taxonomy_user";
      const expected = [
        ["photo: black crossbody bag", "bag", "leather"],
        ["photo: sheer fishnets", "legwear", "sheer"],
        ["photo: oversized corduroy shacket", "outerwear", "corduroy"],
        ["photo: vintage denim jorts", "bottom", "denim"],
        ["photo: pearl claw clip", "accessory", "smooth"],
        ["photo: silver leather ballet flats", "shoes", "leather"],
        ["photo: silk lace corset", "top", "silk"],
      ];
      for (const [text, cat, tex] of expected) {
        const res = await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId, text }),
        });
        const data = await res.json();
        assert.match(data.reply, new RegExp(`\\(${cat},`, "i"));
        assert.match(data.reply, new RegExp(`, ${tex},`, "i"));
      }
    });
  });

  it("breaks down outfit photos into closet pieces or reviews the outfit based on user choice", async () => {
    const mockOutfitAnalyzer = async () => ({
      items: [
        { label: "Black baby tee", category: "top", color: "black", texture: "cotton", tags: ["casual"], confident: true },
        { label: "Pleated plaid mini skirt", category: "bottom", color: "red", texture: "wool", tags: ["smart"], confident: true },
        { label: "Black sheer stockings", category: "legwear", color: "black", texture: "sheer", tags: ["smart"], confident: true },
      ],
    });
    const mockOutfitReviewer = async () =>
      "**Fit Rating & Vibe:** 9/10 Indie Sleaze\n**What's Working:** Great texture contrast between wool skirt and sheer stockings.\n**Upgrades:** Add a silver belt.";

    await withServer(
      { outfitAnalyzer: mockOutfitAnalyzer, outfitReviewer: mockOutfitReviewer },
      async (baseUrl) => {
        const fakeDataUrl = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/";

        // 1. Explicit "review this fit" caption -> immediate outfit review
        const revRes = await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: "outfit_review_user", text: "review this fit", imageDataUrl: fakeDataUrl }),
        });
        const revData = await revRes.json();
        assert.equal(revData.ok, true);
        assert.match(revData.reply, /9\/10 Indie Sleaze/i);

        // 2. Explicit "break down and save to closet" caption -> saves all 3 pieces
        const saveRes = await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: "outfit_save_user", text: "break down and save to closet", imageDataUrl: fakeDataUrl }),
        });
        const saveData = await saveRes.json();
        assert.equal(saveData.ok, true);
        assert.match(saveData.reply, /saved 3 piece\(s\)/i);
        assert.match(saveData.reply, /Black baby tee/i);
        assert.match(saveData.reply, /Black sheer stockings/i);

        // 3. No caption on multi-piece outfit -> asks user "save" vs "review", then executes choice
        const askRes = await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: "outfit_ask_user", text: "", imageDataUrl: fakeDataUrl }),
        });
        const askData = await askRes.json();
        assert.match(askData.reply, /reply "save"/i);
        assert.match(askData.reply, /reply "review"/i);

        const followRes = await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: "outfit_ask_user", text: "save" }),
        });
        const followData = await followRes.json();
        assert.match(followData.reply, /saved 3 piece\(s\)/i);

        // 4. Single-item upload followed by follow-up "break down the outfit and add it to my closet" remembers lastPhoto
        await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: "remember_photo_user", text: "", imageDataUrl: fakeDataUrl }),
        });
        const memRes = await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: "remember_photo_user", text: "break down the outfit and add it to my closet" }),
        });
        const memData = await memRes.json();
        assert.match(memData.reply, /saved 3 piece\(s\)/i);
      }
    );
  });

  it("toggles 51-item test closet on and off while preserving user-added items", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "toggle_test_user";

      // 1. Add a real user item
      await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "photo: custom emerald hoodie", useTestCloset: false }),
      });

      // 2. Turn ON 51-item test closet
      const onRes = await fetch(`${baseUrl}/api/test-closet`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, enabled: true }),
      });
      const onData = await onRes.json();
      assert.equal(onData.ok, true);
      assert.equal(onData.enabled, true);
      assert.equal(onData.itemCount, 60);

      // 3. Turn OFF test closet -> only user's custom hoodie remains
      const offRes = await fetch(`${baseUrl}/api/test-closet`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, enabled: false }),
      });
      const offData = await offRes.json();
      assert.equal(offData.ok, true);
      assert.equal(offData.enabled, false);
      assert.equal(offData.itemCount, 1);

      const closetRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "closet", useTestCloset: false }),
      });
      const closetData = await closetRes.json();
      assert.match(closetData.reply, /1 items/i);
      assert.match(closetData.reply, /custom emerald hoodie/i);
    });
  });

  it("gives distinct outfit suggestions across different occasions with the 51-item test closet", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "variety_user";

      const dateRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "date night", useTestCloset: true }),
      });
      const dateData = await dateRes.json();

      const bdayRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "friends birthday", useTestCloset: true }),
      });
      const bdayData = await bdayRes.json();

      const officeRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "office", useTestCloset: true }),
      });
      const officeData = await officeRes.json();

      assert.notEqual(dateData.reply, bdayData.reply);
      assert.notEqual(bdayData.reply, officeData.reply);
      assert.notEqual(dateData.reply, officeData.reply);
    });
  });

  it("reads user profile before suggesting and never suggests womenswear for a male profile", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "male_profile_user";

      await fetch(`${baseUrl}/api/profile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId,
          profile: {
            gender: "male",
            age: "27",
            height: "5'8",
            weight: "75kg",
            bodyType: "skinny fat",
            detailedBodyType: "big belly, short shoulders, slim arms",
            styleGoal: "trendy, flattering fits",
          },
        }),
      });

      const closetRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "closet", useTestCloset: true }),
      });
      const closetData = await closetRes.json();
      assert.doesNotMatch(closetData.reply, /\b(lace-trim|knee-high|hobo bag|shoulder bag|slip dress|mini skirt|stockings|mary janes)\b/i);

      const res = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "friends birthday", useTestCloset: true }),
      });
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.doesNotMatch(data.reply, /\b(slip dress|mini skirt|midi skirt|stockings|fishnet|lace-trim|knee-high|mary janes|ballet flats|kitten heels|corset|camisole|hobo bag|shoulder bag)\b/i);

      // Date night should not force a bag when not needed
      const dateRes = await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "date night", useTestCloset: true }),
      });
      const dateData = await dateRes.json();
      assert.doesNotMatch(dateData.reply, /^Bag:/m);
    });
  });

  it("retains full chat history during a session and clears it on refresh", async () => {
    await withServer({}, async (baseUrl) => {
      const chatId = "session_history_user";
      for (const msg of ["START", "photo: black tee", "photo: blue jeans", "date night", "warmer", "closet"]) {
        await fetch(`${baseUrl}/api/brain`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId, text: msg }),
        });
      }

      const turnsRes = await fetch(`${baseUrl}/api/turns?chatId=${encodeURIComponent(chatId)}`);
      const turnsData = await turnsRes.json();
      assert.equal(turnsData.turns.length, 12);

      await fetch(`${baseUrl}/api/brain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, text: "refresh" }),
      });

      const afterRes = await fetch(`${baseUrl}/api/turns?chatId=${encodeURIComponent(chatId)}`);
      const afterData = await afterRes.json();
      assert.equal(afterData.turns.length, 0);
    });
  });
});
