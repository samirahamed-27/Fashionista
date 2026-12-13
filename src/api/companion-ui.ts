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
    .photo-bar { display: none; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; padding: 8px 10px; border-radius: 10px; background: #111318; border: 1px solid var(--border); }
    .photo-chip { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text); }
    .photo-chip img { width: 34px; height: 34px; object-fit: cover; border-radius: 6px; border: 1px solid var(--border); }
    .photo-remove { background: transparent; color: var(--muted); border: 1px solid var(--border); border-radius: 999px; width: 22px; height: 22px; cursor: pointer; font-size: 12px; line-height: 1; }
    .mode-pills { display: inline-flex; gap: 6px; }
    .mode-pill { background: #232732; color: var(--muted); border: 1px solid var(--border); border-radius: 999px; padding: 4px 10px; font-size: 12px; cursor: pointer; font-weight: 600; }
    .mode-pill.active { background: #1e3a8a; color: #dbeafe; border-color: #3b82f6; }
    form#demo-form { display: flex; gap: 8px; align-items: center; padding: 2px; border-radius: 12px; transition: background 0.15s ease; }
    form#demo-form.drag-over { background: rgba(59, 130, 246, 0.12); outline: 1px dashed var(--accent); }
    button.attach-btn { flex-shrink: 0; background: #232732; color: var(--text); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; cursor: pointer; font-size: 16px; line-height: 1; }
    input[type="text"] { flex: 1; min-width: 0; padding: 11px 14px; border-radius: 10px; border: 1px solid var(--border); background: #0f1115; color: var(--text); font-size: 15px; }
    button.send { flex-shrink: 0; background: var(--green); color: #052e16; font-weight: 700; border: none; border-radius: 10px; padding: 11px 18px; cursor: pointer; font-size: 15px; }
    button.tip-btn { background: transparent; color: #fde68a; border: 1px solid #854d0e; border-radius: 10px; padding: 9px 14px; cursor: pointer; font-size: 13px; font-weight: 600; }
    .reply-box { margin-top: 14px; padding: 12px 14px; border-radius: 10px; background: #111318; border: 1px solid var(--border); white-space: pre-wrap; font-size: 14px; min-height: 48px; }
    .telemetry-pill { display: none; margin-top: 10px; padding: 6px 10px; border-radius: 999px; background: #111827; border: 1px solid #1f2937; color: #93c5fd; font-size: 12px; }
    .card-img { margin-top: 12px; max-width: 320px; border-radius: 12px; border: 1px solid var(--border); display: none; }
    .closet-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; margin-top: 10px; }
    .closet-tile { background: #111318; border: 1px solid var(--border); border-radius: 10px; padding: 8px; font-size: 12px; }
    .closet-tile img { width: 100%; height: 96px; object-fit: contain; background: #f7f5f0; border-radius: 8px; margin-bottom: 6px; }
    .cooldown-pill { display: inline-block; margin-top: 4px; font-size: 10px; padding: 2px 6px; border-radius: 999px; background: #3f2d14; color: #fcd34d; }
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
        <button class="chip" type="button" onclick="sendSample('skip')">skip</button>
      </div>
      <div id="photo-bar" class="photo-bar">
        <div class="photo-chip">
          <img id="photo-thumb" alt="Selected upload preview" />
          <span id="photo-name">photo.jpg</span>
          <button id="photo-remove" class="photo-remove" type="button" title="Remove photo" onclick="clearSelectedPhoto()">×</button>
        </div>
        <div class="mode-pills">
          <button id="mode-compare" class="mode-pill active" type="button" onclick="setPhotoMode('compare')">Compare &amp; Improve</button>
          <button id="mode-ingest" class="mode-pill" type="button" onclick="setPhotoMode('ingest')">Save to Closet</button>
        </div>
      </div>
      <form id="demo-form">
        <input id="photo-input" type="file" accept="image/png,image/jpeg,image/webp" hidden />
        <button id="photo-btn" class="attach-btn" type="button" title="Attach outfit or garment photo (or drop/paste)">📷</button>
        <input id="msg-input" type="text" value="3-day work trip to London" placeholder="Ask for an outfit, paste/drop a photo, or check your look..." />
        <button class="send" type="submit">Send</button>
      </form>
      <div id="reply-box" class="reply-box">Tap a sample, drop/attach a photo, or type an occasion above.</div>
      <div id="telemetry-pill" class="telemetry-pill"></div>
      <img id="card-preview" class="card-img" alt="Outfit flat-lay preview" />
    </div>

    <div class="card">
      <h2>My Private Closet <span id="closet-count" style="color:var(--muted); font-size:13px;">(0 items)</span></h2>
      <div id="closet-grid" class="closet-grid" style="color: var(--muted); font-size: 13px;">No saved garments yet.</div>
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

    let pendingPhoto = null;
    let selectedPhotoMode = "compare";

    function setPhotoMode(mode) {
      selectedPhotoMode = mode === "ingest" ? "ingest" : "compare";
      document.getElementById("mode-compare").classList.toggle("active", selectedPhotoMode === "compare");
      document.getElementById("mode-ingest").classList.toggle("active", selectedPhotoMode === "ingest");
    }

    function clearSelectedPhoto() {
      pendingPhoto = null;
      document.getElementById("photo-input").value = "";
      document.getElementById("photo-bar").style.display = "none";
      document.getElementById("photo-thumb").removeAttribute("src");
    }

    function compressImageFile(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Failed to read image"));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error("Invalid image file"));
          img.onload = () => {
            const maxW = 1024;
            const scale = img.width > maxW ? maxW / img.width : 1;
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
            const base64 = dataUrl.split(",")[1] || "";
            resolve({
              base64,
              mimeType: "image/jpeg",
              previewUrl: dataUrl,
              name: file.name || "outfit.jpg"
            });
          };
          img.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
      });
    }

    async function handleSelectedFile(file) {
      if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) return;
      try {
        const compressed = await compressImageFile(file);
        pendingPhoto = compressed;
        document.getElementById("photo-thumb").src = compressed.previewUrl;
        document.getElementById("photo-name").textContent = compressed.name;
        document.getElementById("photo-bar").style.display = "flex";
      } catch (err) {
        document.getElementById("reply-box").textContent = err && err.message ? err.message : "Could not load image file.";
      }
    }

    function formatTelemetry(mode, t) {
      if (!t) return "";
      const parts = ["Mode: " + mode];
      if (t.llm && t.llm.model) {
        parts.push("LLM: " + t.llm.model + " (" + t.llm.latencyMs + "ms" + (t.llm.tokensPerSec ? ", " + t.llm.tokensPerSec + " tok/s" : "") + ")");
      }
      if (t.vision && t.vision.length && t.vision[0].model) {
        parts.push("Vision: " + t.vision[0].model + " (" + t.vision[0].latencyMs + "ms)");
      }
      if (t.embed && t.embed.latencyMs) {
        parts.push("Embed: " + t.embed.latencyMs + "ms");
      }
      if (t.renderMs) {
        parts.push("Card: " + t.renderMs + "ms");
      }
      return parts.join(" · ");
    }

    async function sendMessage(text) {
      const box = document.getElementById("reply-box");
      const img = document.getElementById("card-preview");
      const pill = document.getElementById("telemetry-pill");
      box.textContent = pendingPhoto ? "Analyzing outfit photo..." : "Styling...";
      img.style.display = "none";
      pill.style.display = "none";

      const payload = { chatId: sessionId, text: text || "" };
      if (pendingPhoto) {
        payload.imageBase64 = pendingPhoto.base64;
        payload.mimeType = pendingPhoto.mimeType;
        payload.photoMode = selectedPhotoMode;
      }

      try {
        const res = await fetch("/api/brain", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        clearSelectedPhoto();

        if (!res.ok || data.ok === false) {
          box.textContent = data.error ? String(data.error) : "Request failed (" + res.status + ")";
          return;
        }

        if (data.mode === "outfit_compared") {
          const lines = [
            "Outfit Score: " + data.score + "/10 — " + data.whatWorks,
            ...(data.improvements || []).map(i => "• " + i.slot + ": swap " + i.currentPiece + " → " + i.suggestionText)
          ];
          if (data.missingPiece && data.missingPiece.itemName) {
            lines.push("Gap tip: " + data.missingPiece.itemName + " — " + data.missingPiece.styleMatchTip);
          }
          box.textContent = lines.join("\\n");
        } else {
          box.textContent = data.reply || data.error || "No reply";
        }

        const tSummary = formatTelemetry(data.mode || "turn", data.telemetry);
        if (tSummary) {
          pill.textContent = tSummary;
          pill.style.display = "inline-block";
        }

        if (data.cardImageUrl) {
          img.src = data.cardImageUrl;
          img.style.display = "block";
        }
        await Promise.all([refreshTurns(), refreshCloset()]);
      } catch (err) {
        clearSelectedPhoto();
        box.textContent = err && err.message ? err.message : "Could not reach Fashionista right now.";
      }
    }

    function sendSample(text) {
      document.getElementById("msg-input").value = text;
      sendMessage(text);
    }

    async function refreshCloset() {
      const res = await fetch("/api/closet?chatId=" + encodeURIComponent(sessionId));
      const data = await res.json();
      const countEl = document.getElementById("closet-count");
      const grid = document.getElementById("closet-grid");
      const items = data.items || [];
      countEl.textContent = "(" + items.length + " item" + (items.length === 1 ? "" : "s") + ")";
      if (items.length === 0) {
        grid.textContent = "No saved garments yet.";
        return;
      }
      grid.innerHTML = items.map(i =>
        '<div class="closet-tile">' +
          '<img src="' + i.cutoutImageUrl.replace(/"/g, "&quot;") + '" alt="" />' +
          '<div style="font-weight:600;">' + String(i.sub_type).replace(/</g, "&lt;") + '</div>' +
          '<div style="color:var(--muted);">' + i.category + ' · worn ' + i.wearCount + '×</div>' +
          (i.inCooldown ? '<span class="cooldown-pill">48h cooldown</span>' : '') +
        '</div>'
      ).join("");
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

    const demoForm = document.getElementById("demo-form");
    const photoInput = document.getElementById("photo-input");
    document.getElementById("photo-btn").addEventListener("click", () => photoInput.click());
    photoInput.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleSelectedFile(file);
    });
    demoForm.addEventListener("dragover", (e) => {
      e.preventDefault();
      demoForm.classList.add("drag-over");
    });
    demoForm.addEventListener("dragleave", () => demoForm.classList.remove("drag-over"));
    demoForm.addEventListener("drop", (e) => {
      e.preventDefault();
      demoForm.classList.remove("drag-over");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) handleSelectedFile(file);
    });
    demoForm.addEventListener("paste", (e) => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const item of items) {
        if (item.type && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) handleSelectedFile(file);
          break;
        }
      }
    });
    demoForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = document.getElementById("msg-input").value.trim();
      if (text || pendingPhoto) sendMessage(text);
    });

    refreshTurns();
    refreshCloset();
  </script>
</body>
</html>`;
}
