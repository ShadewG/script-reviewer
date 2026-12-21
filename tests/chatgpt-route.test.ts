import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { callChatGPT } from "../lib/ai/chatgpt";
import { callClaudeDetailed, streamClaudeMessages } from "../lib/ai/anthropic";
import { callGPTDetailed, callGPTMiniDetailed } from "../lib/ai/openai";
import { callSonarDetailed } from "../lib/ai/perplexity";
import { mergeFlags } from "../lib/pipeline/cross-validate";

// A fake `codex` that records its call and answers by scenario. No real account, no network.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-codex-"));
const main = path.join(dir, "codex-main"), backup = path.join(dir, "codex-backup");
for (const h of [main, backup]) { fs.mkdirSync(h); fs.writeFileSync(path.join(h, "auth.json"), "{}"); }
const calls = path.join(dir, "calls.jsonl"), scenario = path.join(dir, "scenario");
const bin = path.join(dir, "codex");
fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("fs");
const a = process.argv.slice(2);
const arg = (f) => a[a.indexOf(f) + 1];
let stdin = ""; process.stdin.on("data", (d) => stdin += d).on("end", () => {
  const home = process.env.CODEX_HOME, model = arg("-m"), mode = fs.readFileSync(${JSON.stringify(scenario)}, "utf8");
  fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ home, model, args: a, stdin, hasKey: !!process.env.OPENROUTER_API_KEY }) + "\\n");
  const fail = (m) => { console.error(m); process.exit(1); };
  if (mode === "always-fail") fail("boom");
  if (mode === "sol-missing" && model === "gpt-6-sol") fail("model_not_found");
  if (mode === "main-fails" && home.endsWith("codex-main")) fail("usage limit reached");
  fs.writeFileSync(arg("-o"), mode === "json" ? '{"risks":[]}' : "answer from " + model + " on " + require("path").basename(home));
});
`, { mode: 0o755 });

process.env.SCRIPT_SHIELD_CODEX_BIN = bin;
process.env.SCRIPT_SHIELD_CODEX_HOME = main;
process.env.SCRIPT_SHIELD_CODEX_BACKUPS = backup;
process.env.SCRIPT_SHIELD_CODEX_RETRY_MS = "1";
process.env.OPENROUTER_API_KEY = "test-key-not-real";
delete process.env.SCRIPT_SHIELD_AI;

// Any HTTP request (OpenRouter or otherwise) is counted.
const requests: string[] = [];
globalThis.fetch = (async (url: unknown) => {
  requests.push(String(url));
  return new Response(JSON.stringify({ model: "or/model", choices: [{ message: { content: "via openrouter" } }], usage: {} }),
    { headers: { "content-type": "application/json" } });
}) as typeof fetch;

const run = (mode: string) => { fs.writeFileSync(scenario, mode); fs.writeFileSync(calls, ""); requests.length = 0; };
const seen = () => fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

test("structured call: schema, stdin prompt, main account, sol model, no shell, secrets kept out", async () => {
  run("json");
  const schema = { type: "object", properties: { risks: { type: "array", items: { type: "string" } } } };
  const res = await callChatGPT({ system: "SYS", prompt: "USER TEXT", label: "t", schema });
  assert.equal(res.text, '{"risks":[]}');
  const [c] = seen();
  assert.equal(c.model, "gpt-6-sol");
  assert.ok(c.home.endsWith("codex-main"));
  assert.ok(c.stdin.includes("SYS") && c.stdin.includes("USER TEXT"));
  assert.ok(c.args.includes("--output-schema") && c.args.includes("features.shell_tool=false") && c.args.includes("read-only"));
  assert.equal(c.args[c.args.length - 1], "-");
  assert.equal(c.hasKey, false);
  assert.ok(!c.args.some((x: string) => x.includes("web_search")));
});

test("research call turns web search on", async () => {
  run("ok");
  const res = await callSonarDetailed("who is X");
  assert.match(res.text, /answer from gpt-6-sol/);
  assert.ok(seen()[0].args.includes('web_search="live"'));
});

test("model_not_found on every account falls back to gpt-6-astra", async () => {
  run("sol-missing");
  const res = await callGPTDetailed("s", "p");
  assert.equal(res.model, "gpt-6-astra");
  assert.deepEqual(seen().map((c) => c.model), ["gpt-6-sol", "gpt-6-sol", "gpt-6-astra"]);
});

test("a failure on the main account is retried once on the backup account", async () => {
  run("main-fails");
  const res = await callGPTMiniDetailed("s", "p");
  assert.match(res.text, /on codex-backup/);
  assert.deepEqual(seen().map((c) => path.basename(c.home)), ["codex-main", "codex-backup"]);
});

test("both accounts failing fails the step and never reaches OpenRouter", async () => {
  run("always-fail");
  await assert.rejects(callClaudeDetailed("s", "p"), /ChatGPT call failed/);
  assert.equal(seen().length, 2);
  assert.equal(requests.length, 0);
});

test("chatgpt route sends no OpenRouter request even with OPENROUTER_API_KEY set; chat comes back as one chunk", async () => {
  run("ok");
  await callClaudeDetailed("s", "p");
  await callGPTDetailed("s", "p");
  await callSonarDetailed("q");
  const chunks: string[] = [];
  for await (const t of streamClaudeMessages("s", [{ role: "user", content: "hi" }])) chunks.push(t);
  assert.equal(chunks.length, 1);
  assert.equal(requests.length, 0);
  assert.equal(seen().length, 4);
});

test("SCRIPT_SHIELD_AI=openrouter restores the old path and never starts codex", async () => {
  run("ok");
  process.env.SCRIPT_SHIELD_AI = "openrouter";
  try {
    const res = await callClaudeDetailed("s", "p");
    assert.equal(res.text, "via openrouter");
    assert.ok(requests.length >= 1 && requests.every((u) => u.includes("openrouter.ai")));
    assert.equal(seen().length, 0);
  } finally { delete process.env.SCRIPT_SHIELD_AI; }
});

test("consensus text names the models that ran, not Claude, and keeps the old wording by default", () => {
  const flag = { line: 3, text: "He did it", person: "Bob", riskType: "defamation" as const, severity: "high" as const,
    reasoning: "Accuses a named person of a crime.", saferRewrite: "Police say he did it.", counselReview: false, confidence: 0.8 };
  const named = mergeFlags([flag], [flag], [], { claude: "gpt-6-sol pass 1", gpt: "gpt-6-sol pass 2" });
  assert.match(named.merged[0].reasoning, /^Cross-model consensus \(GPT-6-SOL PASS 1 \+ GPT-6-SOL PASS 2\)/);
  assert.ok(!/claude/i.test(named.merged[0].reasoning));
  assert.equal(named.raw.labels?.claude, "gpt-6-sol pass 1");
  const plain = mergeFlags([flag], [flag], []);
  assert.match(plain.merged[0].reasoning, /^Cross-model consensus \(CLAUDE \+ GPT\)/);
  assert.equal(plain.raw.labels, undefined);
});
