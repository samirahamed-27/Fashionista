export function renderWardrobeCompanionHtml(params: {
  phoneE164?: string;
  realRepliesEnabled?: boolean;
  stripeEnabled?: boolean;
}): string {
  const safePhone = String(params.phoneE164 || "+15550100000").replace(/[^+\d]/g, "");
  const smsHref = `sms:${safePhone}?&body=START`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Fashionista — Private iMessage Outfit &amp; Capsule Stylist</title>
  <style>
    :root { --bg: #0f1115; --card: #181b22; --text: #f3f4f6; --muted: #9ca3af; --accent: #3b82f6; --green: #10b981; --border: #2a2f3a; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    .wrap { max-width: 780px; margin: 0 auto; padding: 28px 18px 60px; }
    .badge { display: inline-block; font-size: 12px; padding: 4px 10px; border-radius: 999px; background: #1e293b; color: #93c5fd; border: 1px solid #334155; }
    h1 { margin: 12px 0 8px; font-size: 30px; letter-spacing: -0.02em; }
    p.sub { margin: 0 0 20px; color: var(--muted); }
    .cta-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 24px; }
    .sms-btn { display: inline-block; background: var(--accent); color: #fff; text-decoration: none; font-weight: 600; padding: 14px 22px; border-radius: 12px; font-size: 16px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 18px; margin-bottom: 20px; }
    .card h2 { margin: 0 0 10px; font-size: 18px; }
    .samples { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .chip { background: #232732; color: var(--text); border: 1px solid var(--border); border-radius: 999px; padding: 6px 12px; font-size: 13px; cursor: pointer; }
    form { display: flex; gap: 8px; }
    input[type="text"] { flex: 1; padding: 11px 14px; border-radius: 10px; border: 1px solid var(--border); background: #0f1115; color: var(--text); font-size: 15px; }
    button.send { background: var(--green); color: #052e16; font-weight: 700; border: none; border-radius: 10px; padding: 11px 18px; cursor: pointer; font-size: 15px; }
    button.tip-btn { background: transparent; color: #fde68a; border: 1px solid #854d0e; border-radius: 10px; padding: 9px 14px; cursor: pointer; font-size: 13px; font-weight: 600; }
    .reply-box { margin-top: 14px; padding: 12px 14px; border-radius: 10px; background: #111318; border: 1px solid var(--border); white-space: pre-wrap; font-size: 14px; min-height: 48px; }
    .card-img { margin-top: 12px; max-width: 320px; border-radius: 12px; border: 1px solid var(--border); display: none; }
    .turn { padding: 10px 12px; border-radius: 10px; margin-bottom: 8px; font-size: 14px; white-space: pre-wrap; }
    .turn.user { background: #1e293b; border-left: 3px solid var(--accent); }
    .turn.assistant { background: #14261f; border-left: 3px solid var(--green); }
    .pro-footer { border-style: dashed; border-color: #3f3f46; background: #14161c; }
  </style>
</head>
<body>
  <div class="wrap">
    <span class="badge">Free &amp; Open · ${params.realRepliesEnabled ? "Live iMessage Mode" : "Local Simulation Mode"}</span>
    <h1>Fashionista</h1>
    <p class="sub">Text photos of your clothes, get weather-smart outfits &amp; multi-day trip packing capsules from your own closet.</p>

    <div class="cta-row">
      <a class="sms-btn" href="${smsHref}">Text START on iMessage</a>
      <span style="color: var(--muted); font-size: 13px;">100% free — no login or payment required</span>
    </div>

    <div class="card">
      <h2>Live Stylist &amp; Trip Packing Tester</h2>
      <div class="samples">
        <button class="chip" type="button" onclick="sendSample('date night in San Francisco')">date night in SF</button>
        <button class="chip" type="button" onclick="sendSample('3-day work trip to London')">3-day work trip to London</button>
        <button class="chip" type="button" onclick="sendSample('1')">swap (1)</button>
        <button class="chip" type="button" onclick="sendSample('wearing this')">wearing this</button>
      </div>
      <form id="demo-form">
        <input id="msg-input" type="text" value="3-day work trip to London" placeholder="Ask for an outfit or trip capsule..." />
        <button class="send" type="submit">Send</button>
      </form>
      <div id="reply-box" class="reply-box">Tap a sample or type an occasion / trip above.</div>
      <img id="card-preview" class="card-img" alt="Outfit flat-lay preview" />
    </div>

    <div class="card">
      <h2>Live Redacted Transcript (Latest 5 Turns)</h2>
      <div id="turns-list" style="color: var(--muted); font-size: 13px;">No turns yet.</div>
    </div>

    <div class="card pro-footer">
      <h2 style="font-size:15px;">Optional Tip &amp; Pro Closet Audit</h2>
      <p style="margin:0 0 12px; color: var(--muted); font-size: 13px;">
        Everything above is completely free. Want a deeper category &amp; weather-gap breakdown or want to support the build?
      </p>
      <button id="stripe-btn" class="tip-btn" type="button" onclick="startProPass()">
        $1 Pro Closet Audit / Tip
      </button>
      <span id="stripe-status" style="margin-left:10px; font-size:12px; color:var(--muted);">
        ${params.stripeEnabled ? "Stripe Checkout ready" : "Optional (Stripe not configured in local mode)"}
      </span>
    </div>
  </div>

  <script>
    const sessionId = localStorage.getItem("fashionista_session") || ("web_" + Math.random().toString(36).slice(2, 10));
    localStorage.setItem("fashionista_session", sessionId);

    async function sendMessage(text) {
      const box = document.getElementById("reply-box");
      const img = document.getElementById("card-preview");
      box.textContent = "Styling...";
      img.style.display = "none";
      const res = await fetch("/api/brain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: sessionId, text })
      });
      const data = await res.json();
      box.textContent = data.reply || data.error || "No reply";
      if (data.cardImageUrl) {
        img.src = data.cardImageUrl;
        img.style.display = "block";
      }
      await refreshTurns();
    }

    function sendSample(text) {
      document.getElementById("msg-input").value = text;
      sendMessage(text);
    }

    async function refreshTurns() {
      const res = await fetch("/api/turns");
      const data = await res.json();
      const list = document.getElementById("turns-list");
      if (!data.turns || data.turns.length === 0) {
        list.textContent = "No turns yet.";
        return;
      }
      list.innerHTML = data.turns.map(t =>
        '<div class="turn ' + (t.role === 'user' ? 'user' : 'assistant') + '">' +
        t.role.toUpperCase() + ': ' + t.text.replace(/</g, "&lt;") +
        '</div>'
      ).join("");
    }

    async function startProPass() {
      const status = document.getElementById("stripe-status");
      status.textContent = "Creating $1 checkout...";
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ senderId: sessionId })
      });
      const data = await res.json();
      if (data.enabled && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      } else {
        status.textContent = "Stripe checkout disabled in this environment (all core features remain free).";
      }
    }

    document.getElementById("demo-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const text = document.getElementById("msg-input").value.trim();
      if (text) sendMessage(text);
    });

    refreshTurns();
  </script>
</body>
</html>`;
}
