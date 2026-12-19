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
  <script>
    try {
      if (localStorage.getItem("fashionista_theme") === "bw") {
        document.documentElement.setAttribute("data-theme", "bw");
      }
    } catch (_) {}
  </script>
  <style>
    :root {
      --bg: #0b0d12;
      --bg-glow: #172033;
      --panel: #151922;
      --panel-alpha: rgba(21, 25, 34, 0.85);
      --text: #f5f5f7;
      --muted: #9898a6;
      --border: #262b38;
      --chip-bg: #202532;
      --chip-hover-bg: #252c3d;
      --badge-bg: rgba(10, 132, 255, 0.14);
      --badge-text: #60a5fa;
      --badge-border: rgba(10, 132, 255, 0.3);
      --imessage-blue: #0a84ff;
      --imessage-gray: #262629;
      --btn-text: #ffffff;
      --bezel: #1c1c1e;
      --bezel-edge: #3a3a3c;
      --iphone-shadow: 0 28px 70px rgba(0, 0, 0, 0.65), inset 0 0 0 2px #111;
      --screen-bg: #000000;
      --ios-chrome-bg: rgba(28, 28, 30, 0.92);
      --ios-chrome-border: rgba(255, 255, 255, 0.08);
      --ios-text: #ffffff;
      --ios-status-text: #f5f5f7;
      --ios-sub: #8e8e93;
      --assistant-text: #f5f5f7;
      --plus-bg: #2c2c2e;
      --plus-text: #aeaeb2;
      --input-bg: #1c1c1e;
      --input-border: #38383a;
      --avatar-bg: linear-gradient(135deg, #0a84ff, #5e5ce6);
      --home-bar: rgba(255, 255, 255, 0.35);
      --toggle-bg: #202532;
      --toggle-text: #f5f5f7;
      --toggle-border: #262b38;
      --select-bg: #0f1115;
    }
    html[data-theme="bw"] {
      --bg: #fffff0;
      --bg-glow: #fffff0;
      --panel: #f5f5f5;
      --panel-alpha: #f5f5f5;
      --text: #0a0a0a;
      --muted: #525252;
      --border: #d4d4d4;
      --chip-bg: #ffffff;
      --chip-hover-bg: #efefef;
      --badge-bg: #f4f4f5;
      --badge-text: #0a0a0a;
      --badge-border: #0a0a0a;
      --imessage-blue: #0a0a0a;
      --imessage-gray: #e5e5e5;
      --btn-text: #ffffff;
      --bezel: #111111;
      --bezel-edge: #262626;
      --iphone-shadow: 0 24px 60px rgba(0, 0, 0, 0.22), inset 0 0 0 2px #111;
      --screen-bg: #ffffff;
      --ios-chrome-bg: #f5f5f5;
      --ios-chrome-border: #e5e5e5;
      --ios-text: #0a0a0a;
      --ios-status-text: #0a0a0a;
      --ios-sub: #525252;
      --assistant-text: #0a0a0a;
      --plus-bg: #e5e5e5;
      --plus-text: #0a0a0a;
      --input-bg: #f5f5f5;
      --input-border: #d4d4d4;
      --avatar-bg: #0a0a0a;
      --home-bar: rgba(10, 10, 10, 0.3);
      --toggle-bg: #0a0a0a;
      --toggle-text: #ffffff;
      --toggle-border: #0a0a0a;
      --select-bg: #ffffff;
    }
    * { box-sizing: border-box; }
    ::selection {
      background: var(--imessage-blue);
      color: #fff;
    }
    :focus-visible {
      outline: 2px solid var(--imessage-blue);
      outline-offset: 2px;
    }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at 20% 10%, var(--bg-glow) 0%, var(--bg) 55%);
      color: var(--text);
      line-height: 1.45;
      min-height: 100vh;
      transition: background 0.2s ease, color 0.2s ease;
    }
    html[data-theme="bw"] body {
      background: #fffff0;
    }
    .layout {
      max-width: 1120px;
      width: 100%;
      margin: 0 auto;
      padding: 32px 24px 48px;
      display: grid;
      grid-template-columns: 1fr 430px;
      gap: 40px;
      align-items: center;
    }
    .info-col {
      min-width: 0;
      width: 100%;
    }
    .mobile-sim-btn {
      display: none;
      align-items: center;
      gap: 8px;
      background: var(--chip-bg);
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
    .top-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 500;
      padding: 4px 11px;
      border-radius: 999px;
      background: var(--badge-bg);
      color: var(--badge-text);
      border: 1px solid var(--badge-border);
    }
    .theme-toggle {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: var(--toggle-bg);
      color: var(--toggle-text);
      border: 1px solid var(--toggle-border);
      border-radius: 999px;
      padding: 6px 13px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }
    .theme-toggle:hover {
      border-color: var(--imessage-blue);
    }
    .theme-swatch {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      border: 1px solid currentColor;
      background: linear-gradient(90deg, #0a0a0a 50%, #ffffff 50%);
      flex-shrink: 0;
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
      color: var(--btn-text);
      text-decoration: none;
      font-weight: 600;
      padding: 13px 20px;
      border-radius: 12px;
      font-size: 15px;
      transition: opacity 0.15s ease;
    }
    .sms-btn:hover { opacity: 0.9; }
    .prompts-card {
      background: var(--panel-alpha);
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
      background: var(--chip-bg);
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
      background: var(--chip-hover-bg);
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
      box-shadow: var(--iphone-shadow);
      display: flex;
      flex-direction: column;
    }
    @media (max-width: 860px) {
      .layout {
        grid-template-columns: 1fr;
        justify-items: center;
        padding: 24px 16px 40px;
      }
      .info-col { text-align: center; }
      .top-bar { justify-content: center; }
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
        height: min(84dvh, 780px);
      }
    }
    .iphone-screen {
      flex: 1;
      min-height: 0;
      background: var(--screen-bg);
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
      color: var(--ios-status-text);
      background: var(--ios-chrome-bg);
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
      color: var(--ios-status-text);
    }
    .imessage-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 14px 10px;
      background: var(--ios-chrome-bg);
      border-bottom: 1px solid var(--ios-chrome-border);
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
      background: var(--avatar-bg);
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
      color: var(--ios-text);
    }
    .contact-sub {
      font-size: 10px;
      color: var(--ios-sub);
    }
    .chat-thread {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 16px 14px 12px;
      background: var(--screen-bg);
    }
    .chat-date {
      text-align: center;
      font-size: 11px;
      color: var(--ios-sub);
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
      padding: 12px 15px;
      border-radius: 18px;
      font-size: 14px;
      line-height: 1.52;
      white-space: pre-wrap;
      word-wrap: break-word;
    }
    .bubble-img {
      display: block;
      max-width: 100%;
      max-height: 220px;
      border-radius: 12px;
      margin-bottom: 6px;
      object-fit: cover;
    }
    .staged-photo-bar {
      display: none;
      align-items: center;
      gap: 10px;
      padding: 8px 12px;
      background: var(--ios-chrome-bg);
      border-top: 1px solid var(--ios-chrome-border);
      font-size: 12px;
      color: var(--ios-sub);
    }
    .staged-photo-bar.show { display: flex; }
    .staged-photo-thumb {
      width: 40px;
      height: 40px;
      border-radius: 8px;
      object-fit: cover;
      flex-shrink: 0;
    }
    .staged-photo-remove {
      margin-left: auto;
      background: var(--plus-bg);
      color: var(--plus-text);
      border: none;
      border-radius: 999px;
      width: 24px;
      height: 24px;
      font-size: 14px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .msg-row.user .bubble {
      background: var(--imessage-blue);
      color: #fff;
      border-bottom-right-radius: 5px;
    }
    .msg-row.assistant .bubble {
      background: var(--imessage-gray);
      color: var(--assistant-text);
      border-bottom-left-radius: 5px;
    }
    .delivered {
      font-size: 10px;
      color: var(--ios-sub);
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
      animation: typingPulse 0.9s infinite cubic-bezier(0.22, 1, 0.36, 1);
    }
    .typing-dots span:nth-child(2) { animation-delay: 0.15s; }
    .typing-dots span:nth-child(3) { animation-delay: 0.3s; }
    @keyframes typingPulse {
      0%, 60%, 100% { transform: translateY(0); opacity: 0.45; }
      30% { transform: translateY(-3px); opacity: 1; }
    }
    @media (prefers-reduced-motion: reduce) {
      .typing-dots span { animation: none; opacity: 0.7; }
      body, .chip, .sms-btn, .theme-toggle { transition: none; }
    }

    .imessage-composer {
      flex-shrink: 0;
      position: relative;
      z-index: 5;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 10px 6px;
      background: var(--screen-bg);
      border-top: 1px solid var(--ios-chrome-border);
    }
    .plus-btn {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      border: none;
      background: var(--plus-bg);
      color: var(--plus-text);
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
      background: var(--input-bg);
      border: 1px solid var(--input-border);
      border-radius: 20px;
      padding: 4px 5px 4px 13px;
      transition: border-color 0.15s ease;
    }
    .input-pill:focus-within {
      border-color: var(--imessage-blue);
    }
    .input-pill input {
      flex: 1;
      background: transparent;
      border: none;
      outline: none;
      color: var(--ios-text);
      font-size: 14px;
      padding: 4px 0;
    }
    .input-pill input:focus-visible { outline: none; }
    .input-pill input::placeholder { color: var(--ios-sub); }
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
      transition: opacity 0.15s ease;
    }
    .send-arrow:hover:not(:disabled) { opacity: 0.9; }
    .send-arrow:disabled { opacity: 0.45; cursor: not-allowed; }
    .clear-chat-btn {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      border: none;
      background: transparent;
      color: var(--imessage-blue);
      font-size: 16px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .clear-chat-btn:hover { background: rgba(128, 128, 128, 0.14); }
    .chat-thread {
      scrollbar-width: thin;
      scrollbar-color: rgba(142, 142, 147, 0.4) transparent;
    }
    .chat-thread::-webkit-scrollbar { width: 5px; }
    .chat-thread::-webkit-scrollbar-thumb {
      background: rgba(142, 142, 147, 0.4);
      border-radius: 999px;
    }
    .settings-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 10px;
      margin-top: 10px;
    }
    .setting-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 12px;
      color: var(--muted);
    }
    .setting-select {
      background: var(--select-bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 9px;
      font-size: 13px;
      cursor: pointer;
    }
    .setting-select:hover { border-color: var(--imessage-blue); }
    .setting-input {
      background: var(--select-bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 9px;
      font-size: 13px;
      font-family: inherit;
      width: 100%;
    }
    .setting-input:hover { border-color: var(--imessage-blue); }
    .setting-input::placeholder { color: var(--muted); opacity: 0.75; }
    .profile-summary {
      cursor: pointer;
      font-size: 15px;
      font-weight: 600;
      list-style: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .profile-summary::-webkit-details-marker { display: none; }
    .profile-save-btn {
      margin-top: 10px;
      background: var(--imessage-blue);
      color: var(--btn-text);
      border: none;
      border-radius: 9px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .profile-save-btn:hover { opacity: 0.9; }
    .settings-status {
      font-size: 11px;
      color: var(--muted);
      margin-top: 8px;
      min-height: 16px;
    }
    .home-bar-wrap {
      background: var(--screen-bg);
      padding: 6px 0 8px;
      display: flex;
      justify-content: center;
    }
    .home-bar {
      width: 120px;
      height: 4px;
      border-radius: 999px;
      background: var(--home-bar);
    }
  </style>
</head>
<body>
  <div class="layout">
    <div class="info-col">
      <div class="top-bar">
        <span class="badge">One Text Away · ${realRepliesEnabled ? "Live iMessage Mode" : "Local Simulation Mode"}</span>
        <button id="theme-toggle" class="theme-toggle" type="button" aria-pressed="false" onclick="toggleBwTheme()">
          <span class="theme-swatch" aria-hidden="true"></span>
          <span id="theme-toggle-label">Black &amp; White: Off</span>
        </button>
      </div>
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
        <div class="top-bar" style="margin-bottom:6px;">
          <h2 style="margin:0;">Try it on the iPhone simulator</h2>
          <button id="test-closet-toggle" class="theme-toggle" type="button" aria-pressed="false" onclick="toggleTestCloset()">
            <span id="test-closet-label">Test Closet (51 items): Off</span>
          </button>
        </div>
        <p id="test-closet-status">Using only the clothes you add. Turn on Test Closet to try 51 varied items across all 8 categories.</p>
        <div class="samples">
          <button class="chip" type="button" onclick="sendSample('friends birthday')">friends birthday</button>
          <button class="chip" type="button" onclick="sendSample('date night')">date night</button>
          <button class="chip" type="button" onclick="sendSample('vibe: old money')">vibe: old money</button>
          <button class="chip" type="button" onclick="sendSample('photo: navy wool coat')">+ navy wool coat</button>
        </div>
      </div>

      <div class="prompts-card" style="margin-top: 16px;">
        <h2>Stylist Settings</h2>
        <p>Customize how Fashionista talks to you.</p>
        <div class="settings-grid">
          <label class="setting-field">
            Personality
            <select id="setting-personality" class="setting-select" onchange="saveSettings()">
              <option value="bestie">Warm Bestie</option>
              <option value="editor">Vogue Editor</option>
              <option value="minimalist">Sharp Minimalist</option>
              <option value="hype">Hype Stylist</option>
            </select>
          </label>
          <label class="setting-field">
            Humor Level
            <select id="setting-humor" class="setting-select" onchange="saveSettings()">
              <option value="low">Low</option>
              <option value="medium" selected>Medium</option>
              <option value="high">High</option>
            </select>
          </label>
          <label class="setting-field">
            Seriousness
            <select id="setting-seriousness" class="setting-select" onchange="saveSettings()">
              <option value="chill">Chill</option>
              <option value="balanced" selected>Balanced</option>
              <option value="strict">Strict</option>
            </select>
          </label>
        </div>
        <div id="settings-status" class="settings-status" aria-live="polite"></div>
      </div>

      <details id="profile-details" class="prompts-card" style="margin-top: 16px;">
        <summary class="profile-summary">
          <span>Personal Style &amp; Body Profile</span>
          <span style="font-size:12px; color:var(--muted); font-weight:500;">Personalize fits</span>
        </summary>
        <p style="margin-top:8px;">Tell Fashionista your proportions and goals so outfits are tailored to you. Or text <code>profile</code> in chat.</p>
        <div class="settings-grid">
          <label class="setting-field">
            Gender
            <input id="profile-gender" class="setting-input" type="text" placeholder="e.g. Male, Female, Non-binary" />
          </label>
          <label class="setting-field">
            Age
            <input id="profile-age" class="setting-input" type="text" placeholder="e.g. 24" />
          </label>
          <label class="setting-field">
            Height
            <input id="profile-height" class="setting-input" type="text" placeholder="e.g. 5'10 or 178 cm" />
          </label>
          <label class="setting-field">
            Weight
            <input id="profile-weight" class="setting-input" type="text" placeholder="e.g. 72 kg or 158 lbs" />
          </label>
          <label class="setting-field">
            Body Type
            <select id="profile-body-type" class="setting-select">
              <option value="">Select...</option>
              <option value="Slim">Slim</option>
              <option value="Athletic">Athletic</option>
              <option value="Average">Average</option>
              <option value="Curvy">Curvy</option>
              <option value="Broad / Muscular">Broad / Muscular</option>
              <option value="Plus-size">Plus-size</option>
              <option value="Petite">Petite</option>
            </select>
          </label>
          <label class="setting-field">
            Usually Wears (optional)
            <input id="profile-usual" class="setting-input" type="text" placeholder="e.g. oversized tees, sneakers" />
          </label>
        </div>
        <div class="settings-grid">
          <label class="setting-field">
            How You Want to Change Your Style (optional)
            <input id="profile-goal" class="setting-input" type="text" placeholder="e.g. sharper smart casual, old money" />
          </label>
        </div>
        <label class="setting-field" style="margin-top:10px;">
          Detailed Body Type (optional)
          <textarea id="profile-details-text" class="setting-input" rows="2" placeholder="Describe how your body is shaped — e.g. belly is big but hands are skinny, thin with big hips, broad shoulders with slim legs, etc."></textarea>
        </label>
        <button class="profile-save-btn" type="button" onclick="saveProfile()">Save Profile</button>
        <div id="profile-status" class="settings-status" aria-live="polite"></div>
      </details>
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
          <div class="back-chev" aria-hidden="true">‹</div>
          <div class="contact-center">
            <div class="avatar" aria-hidden="true">F</div>
            <div class="contact-name">Fashionista</div>
            <div class="contact-sub">iMessage</div>
          </div>
          <button class="clear-chat-btn" type="button" title="Clear messages" aria-label="Clear messages" onclick="sendMessage('refresh')">↻</button>
        </div>

        <div id="chat-thread" class="chat-thread" aria-live="polite">
          <div class="chat-date">iMessage · Today</div>
          <div class="msg-row assistant">
            <div class="bubble" id="welcome-guide-bubble"><strong>How to use Fashionista</strong>

Ask naturally for any occasion (like <em>friends birthday</em> or <em>date night</em>) or any fashion question.


<strong>Commands:</strong>

• <strong>Tap +</strong> (or type <strong>review</strong> / <strong>save</strong> + photo)
  Upload a clothing or full-outfit photo — break it down into closet pieces or get an outfit review.

• <strong>closet</strong>
  View your saved clothes grouped by category.

• <strong>remove &lt;item&gt;</strong>
  Delete an item from your closet.

• <strong>vibe: &lt;style&gt;</strong>
  Get Pinterest-style outfits from your closet (e.g. <em>vibe: old money</em>).

• <strong>warmer / cooler / dressier / swap</strong>
  Tweak the current outfit without starting over.

• <strong>profile</strong>
  View or update your personal style &amp; body profile.

• <strong>refresh</strong> (or <strong>↻</strong>)
  Clear all messages and start fresh.</div>
          </div>
          <div class="msg-row assistant">
            <div class="bubble" id="welcome-profile-bubble"><strong>Before we start — tell me about you!</strong>

Share your details so I can tailor fits, proportions, and outfits specifically to your body and style:

• <strong>Gender &amp; Age</strong> (e.g. Male, 24)

• <strong>Height &amp; Weight</strong> (e.g. 5'10", 72 kg)

• <strong>Body Type</strong> (Slim, Athletic, Average, Curvy, Broad, Plus-size, Petite)

• <strong>Usually Wears</strong> <em>(optional)</em> — e.g. oversized tees, sneakers

• <strong>Style Goal</strong> <em>(optional)</em> — how you want to change your style (e.g. sharper smart casual)

• <strong>Detailed Body Type</strong> <em>(optional)</em> — describe how your body is shaped (e.g. belly is big but hands are skinny, or thin with big hips)


Just reply in your own words — a paragraph or quick notes like <em>"27 male, 5'8, 75kg, skinny fat, big belly, slim arms, usually wear fitted shirts, want trendy outfits"</em>.</div>
          </div>
        </div>

        <div id="staged-photo-bar" class="staged-photo-bar" aria-live="polite">
          <img id="staged-photo-thumb" class="staged-photo-thumb" alt="Selected photo preview" />
          <span>Photo attached — type e.g. "break down &amp; save" or "review", then tap ↑</span>
          <button class="staged-photo-remove" type="button" aria-label="Remove attached photo" onclick="clearStagedPhoto()">×</button>
        </div>

        <form id="demo-form" class="imessage-composer">
          <input id="photo-file-input" type="file" accept="image/*" hidden onchange="handlePhotoSelected(event)" />
          <button class="plus-btn" type="button" title="Upload clothing photo" aria-label="Upload clothing photo" onclick="openPhotoPicker()">+</button>
          <div class="input-pill">
            <input id="msg-input" type="text" value="" placeholder="iMessage" aria-label="Message Fashionista" autocomplete="off" />
            <button id="send-btn" class="send-arrow" type="submit" aria-label="Send message">↑</button>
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

    function syncThemeButton() {
      const isBw = document.documentElement.getAttribute("data-theme") === "bw";
      const btn = document.getElementById("theme-toggle");
      const label = document.getElementById("theme-toggle-label");
      if (btn) btn.setAttribute("aria-pressed", isBw ? "true" : "false");
      if (label) label.textContent = isBw ? "Black & White: On" : "Black & White: Off";
    }

    function toggleBwTheme() {
      const isBw = document.documentElement.getAttribute("data-theme") === "bw";
      const next = isBw ? "color" : "bw";
      if (next === "bw") {
        document.documentElement.setAttribute("data-theme", "bw");
      } else {
        document.documentElement.removeAttribute("data-theme");
      }
      try {
        localStorage.setItem("fashionista_theme", next);
      } catch (_) {}
      syncThemeButton();
    }

    syncThemeButton();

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

    function appendMessage(role, text, showDelivered = false, imageDataUrl = "") {
      const thread = document.getElementById("chat-thread");
      const row = document.createElement("div");
      row.className = "msg-row " + (role === "user" ? "user" : "assistant");
      const bubble = document.createElement("div");
      bubble.className = "bubble";
      if (imageDataUrl) {
        const img = document.createElement("img");
        img.className = "bubble-img";
        img.src = imageDataUrl;
        img.alt = "Uploaded clothing item";
        bubble.appendChild(img);
      }
      if (text) {
        const span = document.createElement("span");
        span.innerHTML = formatBubbleText(text);
        bubble.appendChild(span);
      }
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

    function getProfileFormValues() {
      return {
        gender: document.getElementById("profile-gender")?.value.trim() || "",
        age: document.getElementById("profile-age")?.value.trim() || "",
        height: document.getElementById("profile-height")?.value.trim() || "",
        weight: document.getElementById("profile-weight")?.value.trim() || "",
        bodyType: document.getElementById("profile-body-type")?.value || "",
        usualClothing: document.getElementById("profile-usual")?.value.trim() || "",
        styleGoal: document.getElementById("profile-goal")?.value.trim() || "",
        detailedBodyType: document.getElementById("profile-details-text")?.value.trim() || "",
      };
    }

    function applyProfileToForm(p = {}) {
      if (document.getElementById("profile-gender")) document.getElementById("profile-gender").value = p.gender || "";
      if (document.getElementById("profile-age")) document.getElementById("profile-age").value = p.age || "";
      if (document.getElementById("profile-height")) document.getElementById("profile-height").value = p.height || "";
      if (document.getElementById("profile-weight")) document.getElementById("profile-weight").value = p.weight || "";
      if (document.getElementById("profile-body-type")) document.getElementById("profile-body-type").value = p.bodyType || "";
      if (document.getElementById("profile-usual")) document.getElementById("profile-usual").value = p.usualClothing || "";
      if (document.getElementById("profile-goal")) document.getElementById("profile-goal").value = p.styleGoal || "";
      if (document.getElementById("profile-details-text")) document.getElementById("profile-details-text").value = p.detailedBodyType || "";
    }

    function loadSavedProfile() {
      try {
        const saved = JSON.parse(localStorage.getItem("fashionista_profile") || "{}");
        applyProfileToForm(saved);
      } catch {}
    }

    async function saveProfile() {
      const profile = getProfileFormValues();
      localStorage.setItem("fashionista_profile", JSON.stringify(profile));
      const statusEl = document.getElementById("profile-status");
      if (statusEl) statusEl.textContent = "Saving...";
      try {
        await fetch("/api/profile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: sessionId, profile })
        });
        if (statusEl) statusEl.textContent = "Saved! Your stylist will tailor outfits to your profile.";
      } catch {
        if (statusEl) statusEl.textContent = "Saved locally.";
      }
    }

    loadSavedProfile();

    let testClosetEnabled = false;
    try {
      testClosetEnabled = localStorage.getItem("fashionista_test_closet") === "true";
    } catch {}

    function syncTestClosetUI() {
      const btn = document.getElementById("test-closet-toggle");
      const label = document.getElementById("test-closet-label");
      const status = document.getElementById("test-closet-status");
      if (btn) btn.setAttribute("aria-pressed", testClosetEnabled ? "true" : "false");
      if (label) label.textContent = testClosetEnabled ? "Test Closet (51 items): On" : "Test Closet (51 items): Off";
      if (status) {
        status.textContent = testClosetEnabled
          ? "Test Closet ON — 51 sample pieces loaded across all 8 categories (plus any clothes you add)."
          : "Test Closet OFF — using only the clothes you add.";
      }
    }

    async function toggleTestCloset() {
      testClosetEnabled = !testClosetEnabled;
      try {
        localStorage.setItem("fashionista_test_closet", testClosetEnabled ? "true" : "false");
      } catch {}
      syncTestClosetUI();
      try {
        await fetch("/api/test-closet", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatId: sessionId, enabled: testClosetEnabled }),
        });
      } catch {}
    }

    syncTestClosetUI();

    const initialGuideEl = document.getElementById("welcome-guide-bubble");
    const GUIDE_HTML = initialGuideEl ? initialGuideEl.innerHTML : "Messages cleared! Tell me where you're headed or ask any fashion question.";
    const initialProfileEl = document.getElementById("welcome-profile-bubble");
    const PROFILE_PROMPT_HTML = initialProfileEl ? initialProfileEl.innerHTML : "";

    let isSending = false;

    async function sendMessage(text, imageDataUrl = "") {
      if (isSending) return;
      isSending = true;
      const sendBtn = document.getElementById("send-btn");
      if (sendBtn) sendBtn.disabled = true;

      const input = document.getElementById("msg-input");
      input.value = "";
      document.querySelectorAll(".delivered").forEach(el => el.remove());
      appendMessage("user", text || (imageDataUrl ? "" : ""), true, imageDataUrl);
      showTyping();
      const startedAt = Date.now();

      try {
        const res = await fetch("/api/brain", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId: sessionId,
            text,
            imageDataUrl,
            useTestCloset: testClosetEnabled,
            settings: getSelectedSettings(),
            profile: getProfileFormValues()
          })
        });
        const data = await res.json();
        const elapsed = Date.now() - startedAt;
        if (elapsed < 280) {
          await new Promise((r) => setTimeout(r, 280 - elapsed));
        }
        hideTyping();
        if (data.settings) {
          if (data.settings.personality) document.getElementById("setting-personality").value = data.settings.personality;
          if (data.settings.humor) document.getElementById("setting-humor").value = data.settings.humor;
          if (data.settings.seriousness) document.getElementById("setting-seriousness").value = data.settings.seriousness;
          localStorage.setItem("fashionista_settings", JSON.stringify(data.settings));
        }
        if (data.profile) {
          applyProfileToForm(data.profile);
          localStorage.setItem("fashionista_profile", JSON.stringify(data.profile));
        }
        if (data.openProfile) {
          const detailsEl = document.getElementById("profile-details");
          if (detailsEl) detailsEl.open = true;
        }
        if (data.cleared) {
          const thread = document.getElementById("chat-thread");
          thread.innerHTML =
            '<div class="chat-date">iMessage · Today</div>' +
            '<div class="msg-row assistant"><div class="bubble">' + GUIDE_HTML + '</div></div>' +
            (PROFILE_PROMPT_HTML ? '<div class="msg-row assistant"><div class="bubble">' + PROFILE_PROMPT_HTML + '</div></div>' : '');
          scrollThread();
          return;
        }
        appendMessage("assistant", data.reply || data.error || "No reply");
      } catch (err) {
        hideTyping();
        appendMessage("assistant", "Could not reach Fashionista right now.");
      } finally {
        isSending = false;
        if (sendBtn) sendBtn.disabled = false;
      }
    }

    function openSimulator() {
      const wrap = document.getElementById("iphone-wrap");
      wrap.classList.add("open");
      wrap.setAttribute("role", "dialog");
      wrap.setAttribute("aria-modal", "true");
      scrollThread();
    }

    function closeSimulator() {
      const wrap = document.getElementById("iphone-wrap");
      wrap.classList.remove("open");
      wrap.removeAttribute("role");
      wrap.removeAttribute("aria-modal");
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const wrap = document.getElementById("iphone-wrap");
        if (wrap && wrap.classList.contains("open")) closeSimulator();
      }
    });

    function sendSample(text) {
      openSimulator();
      sendMessage(text);
    }

    function openPhotoPicker() {
      const picker = document.getElementById("photo-file-input");
      if (picker) picker.click();
    }

    function resizeImageToDataUrl(file, maxSide = 1024) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("read_failed"));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => resolve(String(reader.result || ""));
          img.onload = () => {
            const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.84));
          };
          img.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
      });
    }

    let pendingPhotoDataUrl = "";

    function clearStagedPhoto() {
      pendingPhotoDataUrl = "";
      const bar = document.getElementById("staged-photo-bar");
      const thumb = document.getElementById("staged-photo-thumb");
      if (bar) bar.classList.remove("show");
      if (thumb) thumb.src = "";
    }

    async function handlePhotoSelected(event) {
      const file = event.target?.files?.[0];
      if (!file) return;
      event.target.value = "";
      try {
        const dataUrl = await resizeImageToDataUrl(file);
        if (dataUrl) {
          pendingPhotoDataUrl = dataUrl;
          const bar = document.getElementById("staged-photo-bar");
          const thumb = document.getElementById("staged-photo-thumb");
          if (thumb) thumb.src = dataUrl;
          if (bar) bar.classList.add("show");
          const input = document.getElementById("msg-input");
          if (input) input.focus();
        }
      } catch {
        appendMessage("assistant", "Could not read that image file. Try a JPEG or PNG photo.");
      }
    }

    async function refreshTurns() {
      try {
        const res = await fetch("/api/turns?chatId=" + encodeURIComponent(sessionId));
        if (!res.ok) return;
        const data = await res.json();
        if (!data.turns || data.turns.length === 0) return;
        const thread = document.getElementById("chat-thread");
        thread.innerHTML =
          '<div class="chat-date">iMessage · Today</div>' +
          '<div class="msg-row assistant"><div class="bubble">' + GUIDE_HTML + '</div></div>' +
          (PROFILE_PROMPT_HTML ? '<div class="msg-row assistant"><div class="bubble">' + PROFILE_PROMPT_HTML + '</div></div>' : '');
        data.turns.forEach((t, idx) => {
          const isLastUser = t.role === "user" && idx === data.turns.length - 1;
          appendMessage(t.role, t.text, isLastUser);
        });
      } catch {}
    }

    document.getElementById("demo-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("msg-input");
      const text = input.value.trim();
      if (text || pendingPhotoDataUrl) {
        const photo = pendingPhotoDataUrl;
        clearStagedPhoto();
        sendMessage(text, photo);
      }
    });

    refreshTurns();
  </script>
  <script defer src="https://app.merryshipmas.com/u.js" data-project="${safeSlug}"></script>
</body>
</html>`;
}
