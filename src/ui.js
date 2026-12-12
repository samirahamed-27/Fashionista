export function renderCompanionPage({ phoneE164, realRepliesEnabled, projectSlug = "fashionista" }) {
  const safePhone = String(phoneE164 || "+15550100000").replace(/[^+\d]/g, "");
  const safeSlug = String(projectSlug || "fashionista").replace(/[^a-zA-Z0-9_-]/g, "");
  const smsHref = `sms:${safePhone}?&body=START`;
  const isPlaceholder = safePhone === "+15550100000";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Fashionista — Private iMessage Outfit Stylist</title>
  <style>
    :root { --bg: #0f1115; --card: #181b22; --text: #f3f4f6; --muted: #9ca3af; --accent: #3b82f6; --green: #10b981; --border: #2a2f3a; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    .wrap { max-width: 760px; margin: 0 auto; padding: 28px 18px 60px; }
    .badge { display: inline-block; font-size: 12px; padding: 4px 10px; border-radius: 999px; background: #1e293b; color: #93c5fd; border: 1px solid #334155; }
    h1 { margin: 12px 0 8px; font-size: 30px; letter-spacing: -0.02em; }
    p.sub { margin: 0 0 20px; color: var(--muted); }
    .cta-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 28px; }
    .sms-btn { display: inline-block; background: var(--accent); color: #fff; text-decoration: none; font-weight: 600; padding: 14px 22px; border-radius: 12px; font-size: 16px; }
    .sms-btn:hover { opacity: 0.92; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 18px; margin-bottom: 20px; }
    .card h2 { margin: 0 0 10px; font-size: 18px; }
    .samples { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .chip { background: #232732; color: var(--text); border: 1px solid var(--border); border-radius: 999px; padding: 6px 12px; font-size: 13px; cursor: pointer; }
    .chip:hover { border-color: var(--accent); }
    form { display: flex; gap: 8px; }
    input[type="text"] { flex: 1; padding: 11px 14px; border-radius: 10px; border: 1px solid var(--border); background: #0f1115; color: var(--text); font-size: 15px; }
    button.send { background: var(--green); color: #052e16; font-weight: 700; border: none; border-radius: 10px; padding: 11px 18px; cursor: pointer; font-size: 15px; }
    .reply-box { margin-top: 14px; padding: 12px 14px; border-radius: 10px; background: #111318; border: 1px solid var(--border); white-space: pre-wrap; font-size: 14px; min-height: 48px; }
    .turn { padding: 10px 12px; border-radius: 10px; margin-bottom: 8px; font-size: 14px; white-space: pre-wrap; }
    .turn.user { background: #1e293b; border-left: 3px solid var(--accent); }
    .turn.assistant { background: #14261f; border-left: 3px solid var(--green); }
    .meta { font-size: 11px; color: var(--muted); margin-bottom: 4px; }
  </style>
</head>
<body>
  <div class="wrap">
    <span class="badge">One Text Away · ${realRepliesEnabled ? "Live iMessage Mode" : "Local Simulation Mode"}</span>
    <h1>Fashionista</h1>
    <p class="sub">Text photos of your clothes to save them in a private closet. Text an occasion to get an outfit from what you already own.</p>

    <div class="cta-row">
      <a class="sms-btn" href="${smsHref}">Text START on iMessage</a>
      <span style="color: var(--muted); font-size: 13px;">
        ${isPlaceholder ? "Simulated number (set LINQ_PHONE_E164 in .env for live iPhone)" : `Number: ${safePhone}`}
      </span>
    </div>

    <div class="card">
      <h2>Web Demo (No iPhone Required)</h2>
      <p style="margin:0 0 12px; color: var(--muted); font-size: 13px;">
        Pre-loaded with <code>[SIMULATED SAMPLE]</code> closet items for this browser session. Your closet stays isolated from other visitors.
      </p>
      <div class="samples">
        <button class="chip" type="button" onclick="sendSample('START')">START</button>
        <button class="chip" type="button" onclick="sendSample('photo: navy wool coat')">photo: navy wool coat</button>
        <button class="chip" type="button" onclick="sendSample('date night')">date night</button>
        <button class="chip" type="button" onclick="sendSample('warmer')">warmer</button>
        <button class="chip" type="button" onclick="sendSample('ski trip')">ski trip (missing items)</button>
      </div>
      <form id="demo-form">
        <input id="msg-input" type="text" value="date night" placeholder="Type a clothing photo or occasion..." />
        <button class="send" type="submit">Send</button>
      </form>
      <div id="reply-box" class="reply-box">Tap a sample or type a message above to test Fashionista.</div>
    </div>

    <div class="card">
      <h2>Live Redacted Transcript (Latest 5 Turns)</h2>
      <div id="turns-list" style="color: var(--muted); font-size: 13px;">No turns yet.</div>
    </div>
  </div>

  <script>
    const sessionId = localStorage.getItem("fashionista_session") || ("web_" + Math.random().toString(36).slice(2, 10));
    localStorage.setItem("fashionista_session", sessionId);

    async function sendMessage(text) {
      const box = document.getElementById("reply-box");
      box.textContent = "Thinking...";
      const res = await fetch("/api/brain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: sessionId, text, seedSamples: true })
      });
      const data = await res.json();
      box.textContent = data.reply || data.error || "No reply";
      await refreshTurns();
    }

    function sendSample(text) {
      document.getElementById("msg-input").value = text;
      sendMessage(text);
    }

    async function refreshTurns() {
      const res = await fetch("/api/turns?chatId=" + encodeURIComponent(sessionId));
      const data = await res.json();
      const list = document.getElementById("turns-list");
      if (!data.turns || data.turns.length === 0) {
        list.textContent = "No turns yet.";
        return;
      }
      list.innerHTML = data.turns.map(t =>
        '<div class="turn ' + (t.role === 'user' ? 'user' : 'assistant') + '">' +
        '<div class="meta">' + t.role.toUpperCase() + ' · ' + t.channel + (t.simulated ? ' · simulated' : '') + '</div>' +
        t.text.replace(/</g, "&lt;") +
        '</div>'
      ).join("");
    }

    document.getElementById("demo-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const text = document.getElementById("msg-input").value.trim();
      if (text) sendMessage(text);
    });

    refreshTurns();
  </script>
  <script defer src="https://app.merryshipmas.com/u.js" data-project="${safeSlug}"></script>
</body>
</html>`;
}
