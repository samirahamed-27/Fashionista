export function renderCompanionPage({ phoneE164, realRepliesEnabled, projectSlug = "fashionista" }) {
  const rawPhone = String(phoneE164 || "+15550100000").replace(/[^+\d]/g, "");
  const safePhone = rawPhone ? (rawPhone.startsWith("+") ? rawPhone : `+${rawPhone}`) : "+15550100000";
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
    :root {
      --bg: #0b0d12;
      --panel: #151922;
      --text: #f5f5f7;
      --muted: #9898a6;
      --border: #262b38;
      --imessage-blue: #0a84ff;
      --imessage-gray: #262629;
      --bezel: #1c1c1e;
      --bezel-edge: #3a3a3c;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at 20% 10%, #172033 0%, var(--bg) 55%);
      color: var(--text);
      line-height: 1.45;
      min-height: 100vh;
    }
    .layout {
      max-width: 1120px;
      margin: 0 auto;
      padding: 32px 24px 48px;
      display: grid;
      grid-template-columns: 1fr 430px;
      gap: 40px;
      align-items: center;
    }
    .mobile-sim-btn {
      display: none;
      align-items: center;
      gap: 8px;
      background: #202532;
      color: var(--text);
      border: 1px solid var(--border);
      font-weight: 600;
      padding: 13px 20px;
      border-radius: 12px;
      font-size: 15px;
      cursor: pointer;
    }
    .mobile-sim-btn:hover { border-color: var(--imessage-blue); }
    .mobile-close-btn {
      display: none;
      margin-bottom: 10px;
      background: rgba(255, 255, 255, 0.14);
      color: #fff;
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 999px;
      padding: 6px 16px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    @media (max-width: 860px) {
      .layout {
        grid-template-columns: 1fr;
        justify-items: center;
        padding: 24px 16px 40px;
      }
      .info-col { text-align: center; }
      .cta-row, .samples { justify-content: center; }
      .mobile-sim-btn { display: inline-flex; }
      .iphone-wrap {
        display: none;
        position: fixed;
        inset: 0;
        z-index: 999;
        background: rgba(0, 0, 0, 0.86);
        backdrop-filter: blur(8px);
        padding: 16px 12px;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .iphone-wrap.open { display: flex; }
      .mobile-close-btn { display: inline-block; }
      .iphone {
        width: 100%;
        max-width: 410px;
        height: min(84vh, 780px);
      }
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 500;
      padding: 4px 11px;
      border-radius: 999px;
      background: rgba(10, 132, 255, 0.14);
      color: #60a5fa;
      border: 1px solid rgba(10, 132, 255, 0.3);
    }
    h1 {
      margin: 14px 0 10px;
      font-size: 40px;
      letter-spacing: -0.03em;
      line-height: 1.1;
    }
    p.sub {
      margin: 0 0 24px;
      color: var(--muted);
      font-size: 16px;
      max-width: 480px;
    }
    .cta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      margin-bottom: 28px;
    }
    .sms-btn {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: var(--imessage-blue);
      color: #fff;
      text-decoration: none;
      font-weight: 600;
      padding: 13px 20px;
      border-radius: 12px;
      font-size: 15px;
      transition: opacity 0.15s ease;
    }
    .sms-btn:hover { opacity: 0.9; }
    .prompts-card {
      background: rgba(21, 25, 34, 0.85);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 18px;
    }
    .prompts-card h2 {
      margin: 0 0 6px;
      font-size: 15px;
      font-weight: 600;
    }
    .prompts-card p {
      margin: 0 0 12px;
      color: var(--muted);
      font-size: 13px;
    }
    .samples {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .chip {
      background: #202532;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 7px 13px;
      font-size: 13px;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .chip:hover {
      border-color: var(--imessage-blue);
      background: #252c3d;
    }

    /* iPhone Mockup */
    .iphone-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .iphone {
      width: 430px;
      max-width: 100%;
      height: min(820px, calc(100vh - 72px));
      min-height: 0;
      background: #000;
      border-radius: 52px;
      padding: 13px;
      border: 3px solid var(--bezel-edge);
      box-shadow: 0 28px 70px rgba(0, 0, 0, 0.65), inset 0 0 0 2px #111;
      display: flex;
      flex-direction: column;
    }
    .iphone-screen {
      flex: 1;
      min-height: 0;
      background: #000;
      border-radius: 38px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      position: relative;
    }
    .ios-status {
      flex-shrink: 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 22px 6px;
      font-size: 13px;
      font-weight: 600;
      background: rgba(28, 28, 30, 0.92);
      position: relative;
    }
    .dynamic-island {
      width: 96px;
      height: 24px;
      background: #000;
      border-radius: 999px;
      position: absolute;
      left: 50%;
      top: 9px;
      transform: translateX(-50%);
    }
    .status-icons {
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 11px;
      color: #f5f5f7;
    }
    .imessage-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 14px 10px;
      background: rgba(28, 28, 30, 0.92);
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .back-chev {
      color: var(--imessage-blue);
      font-size: 20px;
      font-weight: 400;
      width: 32px;
    }
    .contact-center {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
    }
    .avatar {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: linear-gradient(135deg, #0a84ff, #5e5ce6);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 15px;
      color: #fff;
    }
    .contact-name {
      font-size: 12px;
      font-weight: 600;
      color: #fff;
    }
    .contact-sub {
      font-size: 10px;
      color: #8e8e93;
    }
    .chat-thread {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      padding: 14px 12px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      background: #000;
    }
    .chat-date {
      text-align: center;
      font-size: 11px;
      color: #8e8e93;
      margin: 4px 0 10px;
    }
    .msg-row {
      display: flex;
      flex-direction: column;
      max-width: 82%;
    }
    .msg-row.user {
      align-self: flex-end;
      align-items: flex-end;
    }
    .msg-row.assistant {
      align-self: flex-start;
      align-items: flex-start;
    }
    .bubble {
      padding: 9px 13px;
      border-radius: 18px;
      font-size: 14px;
      line-height: 1.38;
      white-space: pre-wrap;
      word-wrap: break-word;
    }
    .msg-row.user .bubble {
      background: var(--imessage-blue);
      color: #fff;
      border-bottom-right-radius: 5px;
    }
    .msg-row.assistant .bubble {
      background: var(--imessage-gray);
      color: #f5f5f7;
      border-bottom-left-radius: 5px;
    }
    .delivered {
      font-size: 10px;
      color: #8e8e93;
      margin-top: 2px;
      padding-right: 4px;
    }
    .typing-dots {
      display: inline-flex;
      gap: 4px;
      padding: 4px 2px;
      align-items: center;
    }
    .typing-dots span {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #8e8e93;
      animation: bounce 1.2s infinite ease-in-out;
    }
    .typing-dots span:nth-child(2) { animation-delay: 0.2s; }
    .typing-dots span:nth-child(3) { animation-delay: 0.4s; }
    @keyframes bounce {
      0%, 60%, 100% { transform: translateY(0); opacity: 0.45; }
      30% { transform: translateY(-4px); opacity: 1; }
    }

    .imessage-composer {
      flex-shrink: 0;
      position: relative;
      z-index: 5;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px 6px;
      background: #000;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
    }
    .plus-btn {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      border: none;
      background: #2c2c2e;
      color: #aeaeb2;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .input-pill {
      flex: 1;
      display: flex;
      align-items: center;
      background: #1c1c1e;
      border: 1px solid #38383a;
      border-radius: 20px;
      padding: 4px 5px 4px 13px;
    }
    .input-pill input {
      flex: 1;
      background: transparent;
      border: none;
      outline: none;
      color: #fff;
      font-size: 14px;
      padding: 4px 0;
    }
    .input-pill input::placeholder { color: #8e8e93; }
    .send-arrow {
      width: 28px;
      height: 28px;
      border-radius: 50%;
      border: none;
      background: var(--imessage-blue);
      color: #fff;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .send-arrow:hover { opacity: 0.9; }
    .home-bar-wrap {
      background: #000;
      padding: 6px 0 8px;
      display: flex;
      justify-content: center;
    }
    .home-bar {
      width: 120px;
      height: 4px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.35);
    }
  </style>
</head>
<body>
  <div class="layout">
    <div class="info-col">
      <span class="badge">One Text Away · ${realRepliesEnabled ? "Live iMessage Mode" : "Local Simulation Mode"}</span>
      <h1>Fashionista</h1>
      <p class="sub">Text photos of your clothes to save them in a private closet. Text any occasion or fashion question to get outfit ideas from what you already own.</p>

      <div class="cta-row">
        <a class="sms-btn" href="${smsHref}">Text START on iMessage</a>
        <button class="mobile-sim-btn" type="button" onclick="openSimulator()">iMessage Simulator</button>
        <span style="color: var(--muted); font-size: 13px;">
          ${isPlaceholder ? "Preview mode · Live iMessage number coming soon" : `Number: ${safePhone}`}
        </span>
      </div>

      <div class="prompts-card">
        <h2>Try it on the iPhone simulator</h2>
        <p>Pre-loaded with sample closet items for this browser session. Tap a quick text or type anything in the iMessage bar.</p>
        <div class="samples">
          <button class="chip" type="button" onclick="sendSample('START')">START</button>
          <button class="chip" type="button" onclick="sendSample('photo: navy wool coat')">photo: navy wool coat</button>
          <button class="chip" type="button" onclick="sendSample('friends birthday')">friends birthday</button>
          <button class="chip" type="button" onclick="sendSample('date night')">date night</button>
          <button class="chip" type="button" onclick="sendSample('vibe: old money')">vibe: old money</button>
          <button class="chip" type="button" onclick="sendSample('warmer')">warmer</button>
          <button class="chip" type="button" onclick="sendSample('what colors go with olive?')">color advice</button>
          <button class="chip" type="button" onclick="sendSample('help')">help</button>
          <button class="chip" type="button" onclick="sendSample('refresh')">refresh</button>
        </div>
      </div>

      <div class="prompts-card" style="margin-top: 16px;">
        <h2>Stylist Settings</h2>
        <p>Customize how Fashionista talks to you.</p>
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-top: 10px;">
          <label style="display:flex; flex-direction:column; gap:4px; font-size:12px; color:var(--muted);">
            Personality
            <select id="setting-personality" onchange="saveSettings()" style="background:#0f1115; color:var(--text); border:1px solid var(--border); border-radius:8px; padding:7px 9px; font-size:13px;">
              <option value="bestie">Warm Bestie</option>
              <option value="editor">Vogue Editor</option>
              <option value="minimalist">Sharp Minimalist</option>
              <option value="hype">Hype Stylist</option>
            </select>
          </label>
          <label style="display:flex; flex-direction:column; gap:4px; font-size:12px; color:var(--muted);">
            Humor Level
            <select id="setting-humor" onchange="saveSettings()" style="background:#0f1115; color:var(--text); border:1px solid var(--border); border-radius:8px; padding:7px 9px; font-size:13px;">
              <option value="low">Low</option>
              <option value="medium" selected>Medium</option>
              <option value="high">High</option>
            </select>
          </label>
          <label style="display:flex; flex-direction:column; gap:4px; font-size:12px; color:var(--muted);">
            Seriousness
            <select id="setting-seriousness" onchange="saveSettings()" style="background:#0f1115; color:var(--text); border:1px solid var(--border); border-radius:8px; padding:7px 9px; font-size:13px;">
              <option value="chill">Chill</option>
              <option value="balanced" selected>Balanced</option>
              <option value="strict">Strict</option>
            </select>
          </label>
        </div>
        <div id="settings-status" style="font-size:11px; color:var(--muted); margin-top:8px;"></div>
      </div>
    </div>

    <div id="iphone-wrap" class="iphone-wrap">
      <button class="mobile-close-btn" type="button" onclick="closeSimulator()">✕ Close Simulator</button>
      <div class="iphone" aria-label="iPhone iMessage Preview">
      <div class="iphone-screen">
        <div class="ios-status">
          <span>9:41</span>
          <div class="dynamic-island"></div>
          <div class="status-icons">
            <span>5G</span>
            <span>100%</span>
          </div>
        </div>

        <div class="imessage-header">
          <div class="back-chev">‹</div>
          <div class="contact-center">
            <div class="avatar">F</div>
            <div class="contact-name">Fashionista</div>
            <div class="contact-sub">iMessage</div>
          </div>
          <div style="width: 32px;"></div>
        </div>

        <div id="chat-thread" class="chat-thread">
          <div class="chat-date">iMessage · Today</div>
          <div class="msg-row assistant">
            <div class="bubble">Hey! Tell me where you're headed (like "friends birthday" or "date night"), ask any fashion question, or tap + to add a piece to your closet.</div>
          </div>
        </div>

        <form id="demo-form" class="imessage-composer">
          <button class="plus-btn" type="button" title="Add closet item" onclick="prefillPhoto()">+</button>
          <div class="input-pill">
            <input id="msg-input" type="text" value="" placeholder="iMessage" autocomplete="off" />
            <button class="send-arrow" type="submit" aria-label="Send">↑</button>
          </div>
        </form>

        <div class="home-bar-wrap">
          <div class="home-bar"></div>
        </div>
      </div>
    </div>
    </div>
  </div>

  <script>
    const sessionId = localStorage.getItem("fashionista_session") || ("web_" + Math.random().toString(36).slice(2, 10));
    localStorage.setItem("fashionista_session", sessionId);

    function formatBubbleText(text) {
      const escaped = String(text || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      return escaped
        .replace(/\\*\\*(.+?)\\*\\*/g, "<strong>$1</strong>")
        .replace(/\\*(.+?)\\*/g, "<em>$1</em>");
    }

    function scrollThread() {
      const thread = document.getElementById("chat-thread");
      thread.scrollTop = thread.scrollHeight;
    }

    function appendMessage(role, text, showDelivered = false) {
      const thread = document.getElementById("chat-thread");
      const row = document.createElement("div");
      row.className = "msg-row " + (role === "user" ? "user" : "assistant");
      const bubble = document.createElement("div");
      bubble.className = "bubble";
      bubble.innerHTML = formatBubbleText(text);
      row.appendChild(bubble);
      if (role === "user" && showDelivered) {
        const del = document.createElement("div");
        del.className = "delivered";
        del.textContent = "Delivered";
        row.appendChild(del);
      }
      thread.appendChild(row);
      scrollThread();
    }

    function showTyping() {
      const thread = document.getElementById("chat-thread");
      const row = document.createElement("div");
      row.id = "typing-indicator";
      row.className = "msg-row assistant";
      row.innerHTML = '<div class="bubble"><div class="typing-dots"><span></span><span></span><span></span></div></div>';
      thread.appendChild(row);
      scrollThread();
    }

    function hideTyping() {
      const el = document.getElementById("typing-indicator");
      if (el) el.remove();
    }

    function getSelectedSettings() {
      return {
        personality: document.getElementById("setting-personality")?.value || "bestie",
        humor: document.getElementById("setting-humor")?.value || "medium",
        seriousness: document.getElementById("setting-seriousness")?.value || "balanced",
      };
    }

    function loadSavedSettings() {
      try {
        const saved = JSON.parse(localStorage.getItem("fashionista_settings") || "{}");
        if (saved.personality) document.getElementById("setting-personality").value = saved.personality;
        if (saved.humor) document.getElementById("setting-humor").value = saved.humor;
        if (saved.seriousness) document.getElementById("setting-seriousness").value = saved.seriousness;
      } catch {}
    }

    async function saveSettings() {
      const settings = getSelectedSettings();
      localStorage.setItem("fashionista_settings", JSON.stringify(settings));
      const statusEl = document.getElementById("settings-status");
      if (statusEl) statusEl.textContent = "Saving...";
      try {
        await fetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: sessionId, settings })
        });
        if (statusEl) statusEl.textContent = "Saved for your session.";
      } catch {
        if (statusEl) statusEl.textContent = "Saved locally.";
      }
    }

    loadSavedSettings();

    async function sendMessage(text) {
      const input = document.getElementById("msg-input");
      input.value = "";
      document.querySelectorAll(".delivered").forEach(el => el.remove());
      appendMessage("user", text, true);
      showTyping();

      try {
        const res = await fetch("/api/brain", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: sessionId, text, seedSamples: true, settings: getSelectedSettings() })
        });
        const data = await res.json();
        hideTyping();
        if (data.settings) {
          if (data.settings.personality) document.getElementById("setting-personality").value = data.settings.personality;
          if (data.settings.humor) document.getElementById("setting-humor").value = data.settings.humor;
          if (data.settings.seriousness) document.getElementById("setting-seriousness").value = data.settings.seriousness;
          localStorage.setItem("fashionista_settings", JSON.stringify(data.settings));
        }
        if (data.cleared) {
          const thread = document.getElementById("chat-thread");
          thread.innerHTML = '<div class="chat-date">iMessage · Today</div>';
          appendMessage("assistant", data.reply || "Messages cleared! Tell me where you're headed or ask any fashion question.");
          return;
        }
        appendMessage("assistant", data.reply || data.error || "No reply");
      } catch (err) {
        hideTyping();
        appendMessage("assistant", "Could not reach Fashionista right now.");
      }
    }

    function openSimulator() {
      document.getElementById("iphone-wrap").classList.add("open");
      scrollThread();
    }

    function closeSimulator() {
      document.getElementById("iphone-wrap").classList.remove("open");
    }

    function sendSample(text) {
      openSimulator();
      sendMessage(text);
    }

    function prefillPhoto() {
      const input = document.getElementById("msg-input");
      input.value = "photo: ";
      input.focus();
    }

    async function refreshTurns() {
      const res = await fetch("/api/turns?chatId=" + encodeURIComponent(sessionId));
      const data = await res.json();
      if (!data.turns || data.turns.length === 0) return;
      const thread = document.getElementById("chat-thread");
      thread.innerHTML = '<div class="chat-date">iMessage · Today</div>';
      data.turns.forEach((t, idx) => {
        const isLastUser = t.role === "user" && idx === data.turns.length - 1;
        appendMessage(t.role, t.text, isLastUser);
      });
    }

    document.getElementById("demo-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("msg-input");
      const text = input.value.trim();
      if (text) sendMessage(text);
    });

    refreshTurns();
  </script>
  <script defer src="https://app.merryshipmas.com/u.js" data-project="${safeSlug}"></script>
</body>
</html>`;
}
