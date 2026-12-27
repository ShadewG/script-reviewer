/* R-8202: the runs API against a built app, a throwaway Postgres and a fake model server. No real model is called.
 * Run: PG_BIN=/usr/lib/postgresql/16/bin node tests/runs-api.e2e.mjs   (after npm run build) */
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const PG = process.env.PG_BIN ?? "/usr/lib/postgresql/16/bin", dir = mkdtempSync(join(tmpdir(), "ss-")), TOKEN = "test-token-test-token-test";
const [PGP, AI, APP, PORTAL] = [55441, 55442, 55443, 55444], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let app, hold = 0, failLegal = false, calls = 0, rechecks = 0, lineChecks = 0, asks = 0;
const answer = (sys) => {
  if (/analyzing a legal document/i.test(sys)) return { docType: "police_report", summary: "A charge sheet.", people: [], events: [], evidence: [], quotes: [{ text: "He was charged in May.", speaker: "Officer" }], verifiableFacts: [{ claim: "Daniel Doe was charged with murder", source: "p.1", confidence: "confirmed" }] };
  if (/script parser/i.test(sys)) return { entities: [{ name: "Daniel Doe", role: "suspect", allegations: [], labels: [] }], profanity: [], graphicContent: [], claims: [], locations: [], dates: [], timeline: [] };
  if (/defamation and media law/i.test(sys)) return [{ line: 1, text: "Daniel Doe is a murderer", person: "Daniel Doe", riskType: "defamation", severity: "high", reasoning: "Not convicted", saferRewrite: "Daniel Doe is charged with murder", counselReview: true, confidence: 0.9 }];
  if (/synthes/i.test(sys)) return { verdict: "borderline", riskScore: 40, summary: "One line to fix.", riskDashboard: { communityGuidelines: "low", ageRestriction: "low", monetization: "full_ads", privacy: "low", legal: "high" }, criticalEdits: [{ line: 1, original: "Daniel Doe is a murderer", suggested: "Daniel Doe is charged with murder", reason: "Not convicted" }], recommendedEdits: [], edsaChecklist: [], legalFlags: [], policyFlags: [] };
  return [];
};
const ai = createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", async () => {
  calls++; await sleep(hold);
  const reply = (content) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "fake", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(content) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })); };
  if (b.includes("fact-checking assistant for a true crime")) { asks++; return res.writeHead(200, { "content-type": "text/event-stream" }), res.end(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, delta: { content: "It is on line 1." } }] })}\n\ndata: [DONE]\n\n`); }
  if (b.includes("media compliance expert")) { rechecks++; return reply({ originalSeverity: "high", newSeverity: "low", changed: true, reasoning: "The evidence names the charge.", recommendation: "Keep it." }); }
  if (b.includes("SINGLE LINE CHANGE")) { lineChecks++; return reply({ legalFlags: [], policyFlags: [], verdict: "clear", summary: "Fine." }); }
  const sys = JSON.parse(b).messages.map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n").slice(0, 600);
  if (failLegal && /defamation and media law/i.test(sys)) { res.writeHead(400, { "content-type": "application/json" }); return res.end('{"error":{"message":"no"}}'); }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "fake", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(answer(sys)) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
}); });
const url = `postgresql://t@127.0.0.1:${PGP}/postgres`, psql = (...a) => execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-qAt", ...a], { encoding: "utf8" });
const base = `http://127.0.0.1:${APP}`, call = async (path, body, headers = { authorization: `Bearer ${TOKEN}` }) => { const r = await fetch(base + path, { redirect: "manual", method: body ? "POST" : "GET", headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }); return { code: r.status, json: await r.json().catch(() => null) }; };
const start = async () => { app = spawn("node", [".next/standalone/server.js"], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: "production", PORT: String(APP), HOSTNAME: "127.0.0.1", DATABASE_URL: url, SCRIPT_SHIELD_AI: "openrouter", OPENROUTER_API_KEY: "fake", OPENROUTER_BASE_URL: `http://127.0.0.1:${AI}/v1`, SCRIPT_SHIELD_RUNS_TOKEN: TOKEN, PORTAL_INTERNAL_URL: `http://127.0.0.1:${PORTAL}`, DESK_LIST_TOKEN: TOKEN + "2", PORTAL_JWT_SECRET: "x".repeat(40), PORTAL_BASE_URL: "http://127.0.0.1:9" } }); for (let i = 0; i < 60; i++) { try { await fetch(base + "/api/runs"); return; } catch { await sleep(250); } } throw new Error("app did not start"); };
const stop = () => new Promise((r) => { app.once("exit", r); app.kill("SIGKILL"); });
const finish = async (id) => { for (let i = 0; i < 240; i++) { const { json } = await call(`/api/runs/${id}`); if (json.status !== "running") return json; await sleep(250); } throw new Error("never finished"); };
const ok = (what) => console.log("ok  " + what);
const body = { sourceKey: "sorter:script:1", kind: "script", title: "Test case", state: "Ohio", caseStatus: "charged", by: "t", segments: [{ id: "s1", text: "Daniel Doe is a murderer, the neighbours say." }, { id: "s2", text: "The court meets in May.", start_s: 5, end_s: 9 }] };
/* Portal's "has this sign-in ended" answer, for the signed-in routes */
const portal = createServer((_q, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end('{"ended":false}'); });
const signedIn = () => { const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), data = `${b64({ alg: "HS256" })}.${b64({ kind: "script-reviewer-session", portalUserId: "p1", discordId: "1", appId: "script-reviewer", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600 })}`;
  return { cookie: `script_shield_portal_session=${data}.${createHmac("sha256", "x".repeat(40)).update(data).digest("base64url")}` }; };
try {
  await new Promise((r) => portal.listen(PORTAL, "127.0.0.1", r));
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
  const r = await finish(a.json.id); hold = 0; assert.equal(r.status, "done"); assert.deepEqual(r.result.notChecked, []); assert.ok(r.riskyLines >= 1);
  const f = r.result.flags.find((x) => x.type === "legal" && x.person === "Daniel Doe");
  assert.equal(f.segmentId, "s1"); assert.equal(f.quote, "Daniel Doe is a murderer"); assert.equal(r.result.mustFix[0].segmentId, "s1");
  assert.equal(r.textHash, createHash("sha256").update(body.segments.map((s) => s.text).join("\n")).digest("hex")); ok("flags carry the segment, the exact words and the hash of what was checked");
  /* R-3034: the reviewer's decisions */
  const id = a.json.id, by = { name: "Kim", id: "sorter:7" }, post = (what, b, headers) => call(`/api/runs/${id}/${what}`, b, headers);
  assert.ok(f.key); assert.equal(f.lineText.includes("Daniel Doe is a murderer"), true);
  assert.equal(f.line, 1); assert.deepEqual([r.originalRiskScore, r.originalVerdict], [null, null]);
  assert.deepEqual([r.result.dismissed, r.result.edits, r.result.originalRiskScore], [[], [], null]);
  for (const [what, b] of [["dismiss", { key: f.key, reason: "False positive", by }], ["recheck", { key: f.key, evidence: "e", by }], ["line", { key: f.key, newText: "x", by }]]) {
    assert.equal((await post(what, b, {})).code, 401);
    assert.equal((await post(what, b, { authorization: `Bearer ${TOKEN}`, "x-forwarded-for": "1.2.3.4" })).code, 401);
    psql("-c", `update reviews set "sourceKey"='other:1' where id='${id}'`);
    assert.equal((await post(what, b)).code, 404); assert.equal((await call(`/api/runs/${id}`)).code, 404);
    psql("-c", `update reviews set "sourceKey"=null where id='${id}'`);
    assert.equal((await post(what, b)).code, 404);
    psql("-c", `update reviews set "sourceKey"='sorter:script:1' where id='${id}'`);
  }
  assert.equal((await call("/api/runs", { ...body, sourceKey: "other:1" })).code, 400);
  assert.equal(rechecks + lineChecks, 0);
  ok("decisions need the token, from this machine, on a check FOIA Sorter started; anything else is refused");
  assert.equal((await post("dismiss", { key: f.key, reason: "because", by })).code, 400);
  assert.equal((await post("dismiss", { key: f.key, reason: "False positive" })).code, 400);
  assert.equal((await post("dismiss", { key: "legal:9:zz", reason: "False positive", by })).code, 404);
  const d1 = await post("dismiss", { key: f.key, reason: "False positive", note: "n", by });
  const d2 = await post("dismiss", { key: f.key, reason: "Accepted risk", by: { name: "Lee", id: "sorter:8" } });
  assert.equal(d1.code, 200); assert.equal(d2.json.result.dismissed.length, 1);
  assert.deepEqual([d2.json.result.dismissed[0].by, d2.json.result.dismissed[0].reason], ["Kim", "False positive"]);
  const stored = () => psql("-c", `select "riskScore" || '|' || verdict from reviews where id='${id}'`).trim();
  assert.deepEqual([d2.json.riskScore, d2.json.verdict, d2.json.result.originalRiskScore], [null, null, null]);
  const lowered = stored(); assert.ok(Number(lowered.split("|")[0]) < 40, lowered);
  const listed = (await call("/api/runs?sourceKey=sorter:script:1")).json.runs[0];
  assert.deepEqual([listed.originalRiskScore, listed.originalVerdict, listed.verdict], [null, null, null]); assert.equal(typeof listed.riskyLines, "number");
  /* a new reason takes the place of the one it names, or nothing happens */
  const first = d2.json.result.dismissed[0], lee = { name: "Lee", id: "sorter:8" };
  const stale = await post("dismiss", { key: f.key, reason: "Accepted risk", by: lee, replaces: first.at - 1 });
  assert.equal(stale.code, 409); assert.equal((await call(`/api/runs/${id}`)).json.result.dismissed[0].by, "Kim");
  const swap = await post("dismiss", { key: f.key, reason: "Cleared by counsel", by: lee, replaces: first.at });
  assert.deepEqual([swap.code, swap.json.result.dismissed.length, swap.json.result.dismissed[0].by], [200, 1, "Lee"]);
  assert.equal((await post("dismiss", { key: f.key, reason: "Accepted risk", by, replaces: first.at })).code, 409);
  await post("dismiss", { key: f.key, restore: true, by });
  assert.equal((await post("dismiss", { key: f.key, reason: "Accepted risk", by, replaces: swap.json.result.dismissed[0].at })).code, 409);
  await post("dismiss", { key: f.key, reason: "False positive", note: "n", by });
  /* the signed-in results page reads and writes the same columns as before */
  const theirs = (await call(`/api/reviews/${id}`, null, signedIn())).json;
  assert.equal(theirs.dismissedFlags[0].key, f.key); assert.equal(theirs.dismissedFlags[0].displayName, "Kim");
  const old = await call(`/api/reviews/${id}/dismiss`, { dismissed: theirs.dismissedFlags }, signedIn());
  assert.equal(old.code, 200); assert.equal(old.json.riskScore, null); assert.equal(stored(), lowered);
  const back = (await post("dismiss", { key: f.key, restore: true, by })).json;
  assert.deepEqual([back.result.dismissed, back.verdict, stored()], [[], null, "40|borderline"]);
  assert.equal((await post("dismiss", { key: f.key, restore: true, by })).code, 200);
  ok("a finding is dismissed once with who and why, lowers the score, and restoring brings the first score back");
  hold = 500; const [c1, c2] = await Promise.all([1, 2].map(() => post("recheck", { key: f.key, evidence: "The charge sheet.", by }))); hold = 0;
  assert.equal(c1.json.newSeverity, "low"); assert.deepEqual(c1.json, c2.json); assert.equal(rechecks, 1);
  assert.deepEqual((await call(`/api/runs/${id}`)).json.result.dismissed, []);
  ok("a recheck pressed twice is one call and stores nothing");
  const text = "Daniel Doe is charged with murder, the neighbours say.";
  assert.equal((await post("line", { key: f.key, newText: text, accept: true, by })).code, 409);
  hold = 500; const [t1, t2] = await Promise.all([1, 2].map(() => post("line", { key: f.key, newText: text, by }))); hold = 0;
  assert.equal(t1.json.verdict, "clear"); assert.equal(t2.json.verdict, "clear"); assert.equal(lineChecks, 2);
  const [s1, s2] = await Promise.all([1, 2].map(() => post("line", { key: f.key, newText: text, accept: true, by })));
  assert.equal(s1.code, 200); assert.equal(s2.json.result.edits.length, 1);
  const edit = s2.json.result.edits[0];
  assert.deepEqual([edit.after, edit.by, edit.verdict, edit.line], [text, "Kim", "clear", 1]); assert.ok(edit.before.includes("is a murderer")); assert.ok(edit.at > 0);
  assert.ok(s2.json.result.dismissed.some((d) => d.key === f.key && d.reason === "Already addressed"));
  assert.equal((await call(`/api/reviews/${id}`, null, signedIn())).json.scriptEdits[0].newText, text);
  ok("only a tested line is saved, once, with who and when, and its flags count as addressed");

  const n = calls; assert.equal((await call("/api/runs", body)).json.id, a.json.id); assert.equal(calls, n);
  const b2 = await call("/api/runs", { ...body, segments: [{ id: "s1", text: "Daniel Doe is charged." }] }); assert.notEqual(b2.json.id, a.json.id); await finish(b2.json.id);
  const list = (await call("/api/runs?sourceKey=sorter:script:1")).json.runs; assert.deepEqual(list.map((x) => x.id), [b2.json.id, a.json.id]); ok("the same text is not paid for twice; changed text is a new run; the list is newest first");

  /* R-3034: supporting documents */
  const doc = { id: "case:file:4", name: "Charge sheet.pdf", text: "Charge sheet. Daniel Doe was charged with murder in May. ".repeat(3) };
  const withDoc = { ...body, sourceKey: "sorter:script:9", documents: [doc] };
  const w = await call("/api/runs", withDoc); assert.equal(w.code, 202); const wr = await finish(w.json.id);
  assert.equal(wr.status, "done"); assert.equal(wr.progress[0].name, "Read the documents");
  assert.deepEqual([wr.result.documents[0].id, wr.result.documents[0].name, wr.result.documents[0].facts[0].claim], ["case:file:4", "Charge sheet.pdf", "Daniel Doe was charged with murder"]);
  assert.equal(wr.result.people.list[0].name, "Daniel Doe"); assert.ok(!JSON.stringify(wr.result.documents).includes("Charge sheet. Daniel"));
  assert.equal((await call("/api/runs", withDoc)).json.id, w.json.id);
  const without = await call("/api/runs", { ...withDoc, documents: [] }); assert.notEqual(without.json.id, w.json.id); assert.equal((await finish(without.json.id)).result.documents.length, 0);
  const before = calls, again = await call("/api/runs", { ...withDoc, again: true }); await finish(again.json.id);
  const reread = calls - before, plain0 = calls; await finish((await call("/api/runs", { ...withDoc, documents: [], again: true })).json.id);
  assert.equal(reread, calls - plain0);
  ok("documents are read, shown with their facts, part of what makes a check the same, and not read twice");
  failLegal = true; const c = await call("/api/runs", { ...body, sourceKey: "sorter:cut:2", kind: "cut" }); const cr = await finish(c.json.id);
  assert.deepEqual(cr.result.notChecked, ["Legal wording"]); assert.ok(!cr.result.flags.some((x) => x.text === "LEGAL REVIEW STAGE FAILED")); 
  assert.deepEqual([cr.verdict, cr.riskScore, cr.originalVerdict, cr.result.dashboard], [null, null, null, {}]); assert.match(cr.result.summary, /^Not checked/);
  failLegal = false; ok("a legal step that failed is named as not checked");
  /* R-3034: the optional fields, follow-up questions and checks made on the standalone page */
  const det = { ...body, sourceKey: "sorter:script:11", videoTitle: "A title", thumbnailDesc: "A mugshot", footageTypes: ["Photos", "Bodycam"] };
  const t = await call("/api/runs", det); assert.equal(t.code, 202); await finish(t.json.id);
  assert.equal(psql("-c", `select "videoTitle" || '|' || "thumbnailDesc" || '|' || "footageTypes"::text from reviews where id='${t.json.id}'`).trim(), 'A title|A mugshot|["Bodycam", "Photos"]');
  assert.deepEqual((await call(`/api/runs/${t.json.id}`)).json.result.details, { videoTitle: "A title", thumbnailDesc: "A mugshot", footageTypes: ["Bodycam", "Photos"] });
  assert.equal((await call("/api/runs", { ...det, footageTypes: ["Bodycam", "Photos"] })).json.id, t.json.id);
  const other = await call("/api/runs", { ...det, thumbnailDesc: "" }); assert.notEqual(other.json.id, t.json.id); await finish(other.json.id);
  assert.equal((await call("/api/runs", { ...det, footageTypes: ["Drone"] })).code, 400); ok("video details are saved and are part of what makes a check the same");
  psql("-c", `update reviews set status='failed', error='x', synthesis=null where id='${other.json.id}'`);
  const kept = calls, res2 = await call("/api/runs", { ...det, thumbnailDesc: "", again: true }); assert.deepEqual([res2.json.id, res2.json.resumed], [other.json.id, true]);
  assert.equal((await finish(other.json.id)).status, "done"); assert.ok(calls - kept < 4); ok("a failed check goes on from its finished steps");
  const ask = (path, q) => call(`/api/runs/${path}/ask`, q);
  assert.equal((await ask(t.json.id, { question: "Which line?" })).json.answer, "It is on line 1."); assert.equal(asks, 1);
  assert.equal((await ask(t.json.id, { question: " " })).code, 400); assert.equal((await call(`/api/runs/${t.json.id}/ask`, { question: "q" }, {})).code, 401);
  ok("a follow-up question about a finished check is answered");
  const long = "The officers arrived at the house early in the morning. ".repeat(20), doc1 = "d".repeat(30);
  psql("-c", `insert into reviews(id,"updatedAt","scriptText","caseState","caseStatus",status,"sourceUrl",synthesis,"riskScore",verdict) values ('aloneonedocxxx',now(),'short','Ohio','charged','completed','https://docs.google.com/document/d/${doc1}/edit','{"summary":"By link.","legalFlags":[],"policyFlags":[],"riskDashboard":{}}',11,'publishable'), ('alonetextxxxxx',now(),'${long}','Ohio','charged','completed',null,null,12,'borderline'), ('aloneotherxxxx',now(),'${long} More.','Ohio','charged','completed',null,null,13,'borderline')`);
  const older = (b, h) => call("/api/runs/older", b, h);
  assert.equal((await older({ docIds: [doc1] }, {})).code, 401);
  const found = (await older({ docIds: [doc1], texts: ["Something else entirely.", long.replaceAll(". ", ".\n")] })).json.runs;
  assert.deepEqual(found.map((x) => [x.id, x.matched]).sort(), [["aloneonedocxxx", "doc"], ["alonetextxxxxx", "text"]]); assert.equal(found.find((x) => x.id === "aloneonedocxxx").riskyLines, 0);
  assert.equal((await older({ docIds: [doc1], id: "aloneonedocxxx" })).json.result.summary, "By link.");
  assert.equal((await older({ docIds: [doc1], id: "aloneotherxxxx" })).code, 404); assert.equal((await older({ texts: ["short"] })).json.runs.length, 0);
  assert.equal((await call("/api/runs/aloneonedocxxx")).code, 404);
  ok("checks made on the standalone page are listed only when they are certainly this script");
  hold = 3000; const d = await call("/api/runs", { ...body, sourceKey: "sorter:script:3" }); await sleep(300); await stop(); hold = 0; await start();
  const dr = (await call(`/api/runs/${d.json.id}`)).json; assert.equal(dr.status, "failed"); assert.match(dr.error, /restart/);
  const e = await call("/api/runs", { ...body, sourceKey: "sorter:script:3" }); assert.equal(e.json.reused, false); await finish(e.json.id); ok("a run cut off by a restart says so and can be started again");
  hold = 2000; for (const k of [5, 6, 7]) assert.equal((await call("/api/runs", { ...body, sourceKey: `sorter:script:${k}` })).code, 202);
  assert.equal((await call("/api/runs", { ...body, sourceKey: "sorter:script:8" })).code, 429); ok("a fourth run at once is told to wait");
  psql("-c", `insert into reviews(id,"updatedAt","scriptText","caseState","caseStatus") values ('oldreviewoldreview',now(),'x','Ohio','charged')`);
  assert.equal((await call("/api/runs/oldreviewoldreview")).code, 404); ok("reviews made on the old site are not handed out here");
  assert.equal((await call("/api/desk-list")).code, 401);
  assert.ok((await call("/api/desk-list", null, { authorization: `Bearer ${TOKEN}2` })).json.length > 3); ok("the search list answers with its own token only");
  /* R-3034: rows as crashed runs left them in the database: completed, "borderline, 50" */
  const dash = `"riskDashboard":{"legal":"medium"}`, crash = (rid, key, synth, warn) => psql("-c", `insert into reviews(id,"updatedAt","scriptText","caseState","caseStatus",status,"sourceKey",synthesis,"analysisWarnings","riskScore",verdict) values ('${rid}',now(),'x','Ohio','charged','completed',${key},'{${synth},${dash}}','${warn}',50,'borderline')`);
  crash("crashedsummaryxx", "'sorter:script:20'", `"summary":"Synthesis stage error: bad JSON."`, "[]");
  crash("crashedyoutubexx", "null", `"summary":"Generally publishable."`, '["YouTube policy stage degraded: SyntaxError"]');
  crash("finefallbackxxxx", "'sorter:script:20'", `"summary":"Fine."`, '["Legal review fallback: GPT only."]');
  const nc = (await call("/api/runs?sourceKey=sorter:script:20")).json.runs, of = (l, rid) => l.find((x) => x.id === rid);
  assert.deepEqual([of(nc, "crashedsummaryxx").verdict, of(nc, "crashedsummaryxx").riskScore, of(nc, "crashedsummaryxx").notChecked], [null, null, ["Summary"]]);
  assert.deepEqual([of(nc, "finefallbackxxxx").verdict, of(nc, "finefallbackxxxx").riskScore, of(nc, "finefallbackxxxx").notChecked], [null, null, []]);
  const site = async (path) => (await call(path, null, signedIn())).json;
  const ncHistory = await site("/api/reviews"), ncOne = await site("/api/reviews/crashedyoutubexx");
  assert.deepEqual([of(ncHistory, "crashedyoutubexx").verdict, of(ncHistory, "crashedyoutubexx").riskScore, of(ncHistory, "crashedyoutubexx").synthesis], [null, null, undefined]);
  assert.deepEqual([ncOne.verdict, ncOne.riskScore, ncOne.synthesis.verdict, ncOne.synthesis.riskDashboard, ncOne.notChecked], [null, null, null, null, ["YouTube rules"]]);
  assert.equal(psql("-c", `select verdict || '|' || "riskScore" from reviews where id='crashedyoutubexx'`).trim(), "borderline|50");
  ok("no check shows a verdict or score, a crashed one says so, and stored rows are untouched");
  console.log("ALL OK");
} finally {
  if (app?.exitCode === null) app.kill("SIGKILL"); portal.close(); portal.closeAllConnections(); ai.close(); ai.closeAllConnections();
  try { execFileSync(`${PG}/pg_ctl`, ["-D", dir + "/d", "-m", "immediate", "stop"], { stdio: "ignore" }); } catch {} rmSync(dir, { recursive: true, force: true });
}
