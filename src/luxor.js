import { LuxorSandbox } from "@luxorai/sandbox";

export function isWebInspoQuery(text) {
  return /^(vibe:|inspo:|pinterest\b|instagram\b|ig\b|reel\b|trend:|search:)/i.test(String(text || "").trim()) ||
    /\b(pinterest|instagram|ig|reels?|hashtag|ootd|grwm|inspo|inspiration|trending|gen\s*z|web search|lookbook ideas)\b/i.test(String(text || ""));
}

/**
 * Run a real Pinterest + Instagram Reels/Posts fashion-hashtag lookup inside an isolated Luxor Linux Sandbox.
 * Safely passes the query via base64 to avoid shell injection and always tears down the session.
 */
export async function fetchWebOutfitInspoWithLuxor({
  query,
  apiKey = process.env.LUXOR_API_KEY || "",
  sandboxFactory = (token) => new LuxorSandbox({ token }),
}) {
  const cleanQuery = String(query || "")
    .replace(/^(vibe:|inspo:|pinterest:|instagram:|ig:|trend:|search:)\s*/i, "")
    .trim();
  if (!apiKey || !cleanQuery) {
    return { ok: false, reason: !apiKey ? "missing_luxor_key" : "empty_query" };
  }

  const startedAt = Date.now();
  const sandbox = sandboxFactory(apiKey);
  let session = null;

  try {
    session = await sandbox.create();
    const pinterestQ = Buffer.from(`site:pinterest.com ${cleanQuery} gen z outfit layering`, "utf8").toString("base64");
    const igQ = Buffer.from(`(site:instagram.com/reel OR site:instagram.com/p) ${cleanQuery} #ootd #genzfashion #streetstyle #grwm`, "utf8").toString("base64");
    const pyScript = [
      "import base64, json, re, urllib.parse, urllib.request",
      "def fetch_ddg(b64q):",
      "    q = base64.b64decode(b64q).decode('utf-8')",
      "    url = 'https://html.duckduckgo.com/html/?q=' + urllib.parse.quote(q)",
      "    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})",
      "    html = urllib.request.urlopen(req, timeout=6).read().decode('utf-8', 'ignore')",
      "    snippets = re.findall(r'class=\"result__snippet[^\"]*\"[^>]*>(.*?)</a>', html, re.S)",
      "    return [re.sub(r'<[^>]+>', '', s).strip() for s in snippets[:2] if s.strip()]",
      `res = {'pinterest': fetch_ddg("${pinterestQ}"), 'instagram': fetch_ddg("${igQ}")}`,
      "print(json.dumps(res))",
    ].join("\n");
    const encodedPy = Buffer.from(pyScript, "utf8").toString("base64");

    const result = await session.run([
      "bash",
      "-lc",
      `python3 -c "import base64; exec(base64.b64decode('${encodedPy}').decode())"`,
    ]);

    if (result.exitCode !== 0) {
      return { ok: false, reason: `sandbox_exit_${result.exitCode}` };
    }

    let parsed = { pinterest: [], instagram: [] };
    try {
      const rawJson = JSON.parse(String(result.stdout || "{}").trim());
      if (Array.isArray(rawJson)) {
        parsed = { pinterest: rawJson, instagram: [] };
      } else if (rawJson && typeof rawJson === "object") {
        parsed = {
          pinterest: Array.isArray(rawJson.pinterest) ? rawJson.pinterest : [],
          instagram: Array.isArray(rawJson.instagram) ? rawJson.instagram : [],
        };
      }
    } catch {
      parsed = { pinterest: [], instagram: [] };
    }

    const combined = [...parsed.pinterest, ...parsed.instagram];

    return {
      ok: true,
      sandboxId: session.id || "luxor-session",
      query: cleanQuery,
      pinterest: parsed.pinterest,
      instagram: parsed.instagram,
      snippets: combined,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      reason: err?.message || "luxor_sandbox_error",
    };
  } finally {
    if (session && typeof session.close === "function") {
      await session.close().catch(() => {});
    }
  }
}
