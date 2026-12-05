"use strict";
// Checkpoint server. No npm packages needed (Node 18+).
//   GET  /            the browser "phone call"
//   GET  /api/status  tells the page whether Claude or script mode is in use
//   POST /api/turn    {utterance, expecting, stepText} -> {intent, minutes?, answer?, source}
const http = require("http");
const fs = require("fs");
const path = require("path");
const { classify } = require("./lib/script");
const { askClaude } = require("./lib/claude");

function loadEnv(file) {
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch { /* no .env file is fine */ }
}
loadEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT) || 3000;
const MODEL = process.env.CHECKPOINT_MODEL || "claude-haiku-5-5";
const hasKey = () => Boolean(process.env.ANTHROPIC_API_KEY);

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
const PUBLIC = path.join(__dirname, "public");

function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 20000) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

async function understand({ utterance, expecting, stepText, recipe }) {
  if (hasKey()) {
    try {
      const r = await askClaude({ apiKey: process.env.ANTHROPIC_API_KEY, model: MODEL, baseUrl: process.env.ANTHROPIC_BASE_URL, utterance, expecting, stepText, recipe });
      return { ...r, source: "claude" };
    } catch (e) {
      console.warn("Claude unavailable, using script mode for this turn:", e.message);
    }
  }
  return { ...classify(utterance, expecting), source: "script" };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/api/status") {
      return send(res, 200, { ai: hasKey() ? "claude" : "script", model: hasKey() ? MODEL : null });
    }
    if (req.method === "POST" && url.pathname === "/api/turn") {
      let body;
      try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: "Bad JSON" }); }
      const utterance = String(body.utterance || "").slice(0, 300);
      if (!utterance.trim()) return send(res, 200, { intent: "unclear", source: "script" });
      const out = await understand({ utterance, expecting: String(body.expecting || ""), stepText: String(body.stepText || "").slice(0, 300), recipe: String(body.recipe || "").slice(0, 80) });
      return send(res, 200, out);
    }
    if (req.method === "GET") {
      const rel = url.pathname === "/" ? "/index.html" : url.pathname;
      const file = path.normalize(path.join(PUBLIC, rel));
      if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, "Forbidden", "text/plain");
      fs.readFile(file, (err, buf) => {
        if (err) return send(res, 404, "Not found", "text/plain");
        send(res, 200, buf, TYPES[path.extname(file)] || "application/octet-stream");
      });
      return;
    }
    send(res, 405, "Method not allowed", "text/plain");
  } catch (e) {
    console.error(e);
    send(res, 500, { error: "Server error" });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Checkpoint is running at http://localhost:${PORT}`);
    console.log(hasKey() ? `AI mode: Claude (${MODEL})` : "Script mode: no ANTHROPIC_API_KEY found, using built-in rules.");
  });
}
module.exports = { server, understand };
