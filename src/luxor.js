import { LuxorSandbox } from "@luxorai/sandbox";

export function isWebInspoQuery(text) {
  return /^(vibe:|inspo:|pinterest\b|trend:|search:)/i.test(String(text || "").trim()) ||
    /\b(pinterest|inspo|inspiration|trending|web search|lookbook ideas)\b/i.test(String(text || ""));
}

/**
 * Run a real web outfit-inspiration lookup inside an isolated Luxor Linux Sandbox.
 * Safely passes the query via base64 to avoid shell injection and always tears down the session.
 */
export async function fetchWebOutfitInspoWithLuxor({
  query,
  apiKey = process.env.LUXOR_API_KEY || "",
  sandboxFactory = (token) => new LuxorSandbox({ token }),
}) {
  const cleanQuery = String(query || "")
    .replace(/^(vibe:|inspo:|pinterest:|trend:|search:)\s*/i, "")
    .trim();
  if (!apiKey || !cleanQuery) {
    return { ok: false, reason: !apiKey ? "missing_luxor_key" : "empty_query" };
  }

  const startedAt = Date.now();
  const sandbox = sandboxFactory(apiKey);
  let session = null;

  try {
    session = await sandbox.create();
    const encodedQuery = Buffer.from(`${cleanQuery} outfit style guide`, "utf8").toString("base64");
    const pyScript = [
      "import base64, json, re, urllib.parse, urllib.request",
      `q = base64.b64decode("${encodedQuery}").decode("utf-8")`,
      "url = 'https://html.duckduckgo.com/html/?q=' + urllib.parse.quote(q)",
      "req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})",
      "html = urllib.request.urlopen(req, timeout=8).read().decode('utf-8', 'ignore')",
      "snippets = re.findall(r'class=\"result__snippet[^\"]*\"[^>]*>(.*?)</a>', html, re.S)",
      "clean = [re.sub(r'<[^>]+>', '', s).strip() for s in snippets[:3]]",
      "print(json.dumps([c for c in clean if c]))",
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

    let snippets = [];
    try {
      snippets = JSON.parse(String(result.stdout || "[]").trim());
    } catch {
      snippets = [];
    }

    return {
      ok: true,
      sandboxId: session.id || "luxor-session",
      query: cleanQuery,
      snippets: Array.isArray(snippets) ? snippets : [],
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
