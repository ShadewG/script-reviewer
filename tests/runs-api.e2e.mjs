/* R-8202: the runs API against a built app, a throwaway Postgres and a fake model server. No real model is called.
 * Run: PG_BIN=/usr/lib/postgresql/16/bin node tests/runs-api.e2e.mjs   (after npm run build) */
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const PG = process.env.PG_BIN ?? "/usr/lib/postgresql/16/bin", dir = mkdtempSync(join(tmpdir(), "ss-")), TOKEN = "test-token-test-token-test";
const [PGP, AI, APP] = [55441, 55442, 55443], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let app, hold = 0, failLegal = false, calls = 0;
const answer = (sys) => {
  if (/script parser/i.test(sys)) return { entities: [{ name: "Daniel Doe", role: "suspect", allegations: [], labels: [] }], profanity: [], graphicContent: [], claims: [], locations: [], dates: [], timeline: [] };
  if (/defamation and media law/i.test(sys)) return [{ line: 1, text: "Daniel Doe is a murderer", person: "Daniel Doe", riskType: "defamation", severity: "high", reasoning: "Not convicted", saferRewrite: "Daniel Doe is charged with murder", counselReview: true, confidence: 0.9 }];
  if (/synthes/i.test(sys)) return { verdict: "borderline", riskScore: 40, summary: "One line to fix.", riskDashboard: { communityGuidelines: "low", ageRestriction: "low", monetization: "full_ads", privacy: "low", legal: "high" }, criticalEdits: [{ line: 1, original: "Daniel Doe is a murderer", suggested: "Daniel Doe is charged with murder", reason: "Not convicted" }], recommendedEdits: [], edsaChecklist: [], legalFlags: [], policyFlags: [] };
  return [];
};
const ai = createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", async () => {
  calls++; await sleep(hold);
  const sys = JSON.parse(b).messages.map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n").slice(0, 600);
  if (failLegal && /defamation and media law/i.test(sys)) { res.writeHead(400, { "content-type": "application/json" }); return res.end('{"error":{"message":"no"}}'); }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "fake", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(answer(sys)) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
}); });
const url = `postgresql://t@127.0.0.1:${PGP}/postgres`, psql = (...a) => execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-qAt", ...a], { encoding: "utf8" });
const base = `http://127.0.0.1:${APP}`, call = async (path, body, headers = { authorization: `Bearer ${TOKEN}` }) => { const r = await fetch(base + path, { redirect: "manual", method: body ? "POST" : "GET", headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }); return { code: r.status, json: await r.json().catch(() => null) }; };
const start = async () => { app = spawn("node", [".next/standalone/server.js"], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: "production", PORT: String(APP), HOSTNAME: "127.0.0.1", DATABASE_URL: url, OPENROUTER_API_KEY: "fake", OPENROUTER_BASE_URL: `http://127.0.0.1:${AI}/v1`, SCRIPT_SHIELD_RUNS_TOKEN: TOKEN, DESK_LIST_TOKEN: TOKEN + "2", PORTAL_JWT_SECRET: "x".repeat(40), PORTAL_BASE_URL: "http://127.0.0.1:9" } }); for (let i = 0; i < 60; i++) { try { await fetch(base + "/api/runs"); return; } catch { await sleep(250); } } throw new Error("app did not start"); };
const stop = () => new Promise((r) => { app.once("exit", r); app.kill("SIGKILL"); });
const finish = async (id) => { for (let i = 0; i < 240; i++) { const { json } = await call(`/api/runs/${id}`); if (json.status !== "running") return json; await sleep(250); } throw new Error("never finished"); };
const ok = (what) => console.log("ok  " + what);
const body = { sourceKey: "sorter:script:1", kind: "script", title: "Test case", state: "Ohio", caseStatus: "charged", by: "t", segments: [{ id: "s1", text: "Daniel Doe is a murderer, the neighbours say." }, { id: "s2", text: "The court meets in May.", start_s: 5, end_s: 9 }] };
try {
  execFileSync(`${PG}/initdb`, ["-D", dir + "/d", "-U", "t", "-A", "trust"], { stdio: "ignore" });
  execFileSync(`${PG}/pg_ctl`, ["-D", dir + "/d", "-w", "-l", dir + "/log", "-o", `-p ${PGP} -c listen_addresses=127.0.0.1 -k ${dir}`, "start"], { stdio: "ignore" });
  /* the tables as they are live today, then our change, its undo and the change again */
  const ddl = execFileSync("npx", ["prisma", "migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"], { encoding: "utf8", env: { ...process.env, DATABASE_URL: url } });
  psql("-c", ddl); psql("-f", "prisma/sql/r8202_down.sql");
  assert.equal(psql("-c", `select count(*) from information_schema.columns where table_name='reviews' and column_name like 'source%' and column_name<>'sourceUrl'`).trim(), "0");
  for (const f of ["up", "up", "down", "up"]) psql("-f", `prisma/sql/r8202_${f}.sql`);
  ok("the table change goes in, out and in again, and twice is fine");
  await new Promise((r) => ai.listen(AI, "127.0.0.1", r)); await start();

  assert.equal((await call("/api/runs?sourceKey=x", null, {})).code, 401);
  assert.equal((await call("/api/runs?sourceKey=x", null, { authorization: "Bearer nope" })).code, 401);
  assert.equal((await call("/api/runs", body, { authorization: `Bearer ${TOKEN}`, "x-forwarded-for": "1.2.3.4" })).code, 401);
  assert.equal((await call("/api/reviews")).code, 401); assert.equal((await call("/api/runs/../reviews")).code, 401);
  ok("no token, a wrong token and anything from outside are refused; the token opens nothing else");
  assert.equal((await call("/api/runs", { ...body, caseStatus: "guilty" })).code, 400);
  assert.equal((await call("/api/runs", { ...body, segments: [body.segments[0], body.segments[0]] })).code, 400);
  assert.equal((await call("/api/runs", { ...body, segments: [{ id: "a", text: " " }] })).code, 400);
  ok("bad input is refused with a reason"); assert.equal(calls, 0);

  hold = 400; const a = await call("/api/runs", body); assert.equal(a.code, 202); assert.equal(a.json.status, "running");
  const twice = await call("/api/runs", { ...body, again: true }); assert.equal(twice.json.id, a.json.id); assert.equal(twice.json.reused, true);
  const mid = (await call(`/api/runs/${a.json.id}`)).json; assert.equal(mid.progress.length, 5); assert.equal(mid.result, null); ok("a start answers at once, shows its steps, and a double press starts one run");
  const r = await finish(a.json.id); hold = 0; assert.equal(r.status, "done"); assert.deepEqual(r.result.notChecked, []);
  const f = r.result.flags.find((x) => x.type === "legal" && x.person === "Daniel Doe");
  assert.equal(f.segmentId, "s1"); assert.equal(f.quote, "Daniel Doe is a murderer"); assert.equal(r.result.mustFix[0].segmentId, "s1");
  assert.equal(r.textHash, createHash("sha256").update(body.segments.map((s) => s.text).join("\n")).digest("hex")); ok("flags carry the segment, the exact words and the hash of what was checked");
  const n = calls; assert.equal((await call("/api/runs", body)).json.id, a.json.id); assert.equal(calls, n);
  const b2 = await call("/api/runs", { ...body, segments: [{ id: "s1", text: "Daniel Doe is charged." }] }); assert.notEqual(b2.json.id, a.json.id); await finish(b2.json.id);
  const list = (await call("/api/runs?sourceKey=sorter:script:1")).json.runs; assert.deepEqual(list.map((x) => x.id), [b2.json.id, a.json.id]); ok("the same text is not paid for twice; changed text is a new run; the list is newest first");

  failLegal = true; const c = await call("/api/runs", { ...body, sourceKey: "sorter:cut:2", kind: "cut" }); const cr = await finish(c.json.id);
  assert.deepEqual(cr.result.notChecked, ["Legal wording"]); assert.ok(!cr.result.flags.some((x) => x.text === "LEGAL REVIEW STAGE FAILED")); failLegal = false; ok("a legal step that failed is named as not checked");
  hold = 3000; const d = await call("/api/runs", { ...body, sourceKey: "sorter:script:3" }); await sleep(300); await stop(); hold = 0; await start();
  const dr = (await call(`/api/runs/${d.json.id}`)).json; assert.equal(dr.status, "failed"); assert.match(dr.error, /restart/);
  const e = await call("/api/runs", { ...body, sourceKey: "sorter:script:3" }); assert.equal(e.json.reused, false); await finish(e.json.id); ok("a run cut off by a restart says so and can be started again");
  hold = 2000; for (const k of [5, 6, 7]) assert.equal((await call("/api/runs", { ...body, sourceKey: `sorter:script:${k}` })).code, 202);
  assert.equal((await call("/api/runs", { ...body, sourceKey: "sorter:script:8" })).code, 429); ok("a fourth run at once is told to wait");
  psql("-c", `insert into reviews(id,"updatedAt","scriptText","caseState","caseStatus") values ('oldreviewoldreview',now(),'x','Ohio','charged')`);
  assert.equal((await call("/api/runs/oldreviewoldreview")).code, 404); ok("reviews made on the old site are not handed out here");
  assert.equal((await call("/api/desk-list")).code, 401);
  assert.ok((await call("/api/desk-list", null, { authorization: `Bearer ${TOKEN}2` })).json.length > 3); ok("the search list answers with its own token only");
  console.log("ALL OK");
} finally {
  if (app?.exitCode === null) app.kill("SIGKILL"); ai.close(); ai.closeAllConnections();
  try { execFileSync(`${PG}/pg_ctl`, ["-D", dir + "/d", "-m", "immediate", "stop"], { stdio: "ignore" }); } catch {} rmSync(dir, { recursive: true, force: true });
}
