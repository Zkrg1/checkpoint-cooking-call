"use strict";
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { parseReply } = require("../lib/claude");

test("parseReply accepts clean JSON and JSON wrapped in text", () => {
  assert.deepStrictEqual(parseReply('{"intent":"next"}'), { intent: "next" });
  assert.deepStrictEqual(parseReply('Sure! {"intent":"minutes","minutes":20} done'), { intent: "minutes", minutes: 20 });
  assert.deepStrictEqual(parseReply('{"intent":"question","answer":"Look at the eggs."}'), { intent: "question", answer: "Look at the eggs." });
});
test("parseReply rejects made-up intents, bad minutes and non-JSON", () => {
  assert.strictEqual(parseReply('{"intent":"turn_stove_on"}'), null);
  assert.strictEqual(parseReply('{"intent":"minutes","minutes":"soon"}'), null);
  assert.strictEqual(parseReply("hello"), null);
});

function listen(srv) { return new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port))); }
function post(port, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port, path: "/api/turn", method: "POST", headers: { "content-type": "application/json" } }, (res) => {
      let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(JSON.parse(d)));
    });
    req.on("error", reject); req.end(JSON.stringify(body));
  });
}

test("server uses Claude when a key is set, and falls back to script mode when Claude fails", async () => {
  let mode = "ok";
  const fake = http.createServer((req, res) => {
    if (mode === "fail") { res.writeHead(500); return res.end("{}"); }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ content: [{ type: "text", text: '{"intent":"question","answer":"Medium heat."}' }] }));
  });
  const fakePort = await listen(fake);
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fakePort}`;
  const { server } = require("../server");
  const port = await listen(server);

  const a = await post(port, { utterance: "how hot should it be", expecting: "next" });
  assert.strictEqual(a.source, "claude");
  assert.strictEqual(a.intent, "question");

  mode = "fail";
  const b = await post(port, { utterance: "next", expecting: "next" });
  assert.strictEqual(b.source, "script");
  assert.strictEqual(b.intent, "next");

  const c = await post(port, { utterance: "   ", expecting: "next" });
  assert.strictEqual(c.intent, "unclear");

  server.close(); fake.close();
  delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_BASE_URL;
});
