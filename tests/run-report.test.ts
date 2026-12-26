import test from "node:test";
import assert from "node:assert/strict";
import { backing, docRefs, extractDocs, sameDocs, DocInput, type StoredDoc } from "../lib/run-documents";
import { peopleView, researchView } from "../lib/run-report";

const facts = (name: string, claim: string) => ({ fileName: name, docType: "police_report", summary: "s", people: [], events: [], evidence: [], quotes: [], verifiableFacts: [{ claim, source: "p.1", confidence: "confirmed" as const }] });
const read = (seen: string[]) => ({
  text: async (t: string, n: string) => { seen.push(`text ${n}`); if (t === "bad") throw new Error("boom sk-secret"); return facts(n, "Officers arrived at nine in the evening"); },
  files: async (f: File[]) => { seen.push(`file ${f[0].name} ${f[0].size}`); return f[0].name === "scan.pdf" ? { documents: [], errors: ["scan.pdf: Claude API error: x is a scanned PDF"] } : { documents: [facts(f[0].name, "The car was red and parked outside")], errors: [] }; },
});

test("a document is text or bytes", () => {
  assert.ok(DocInput.safeParse({ id: "a", name: "n", text: "words" }).success);
  assert.ok(DocInput.safeParse({ id: "a", name: "n", data: "eHk=" }).success);
  assert.ok(!DocInput.safeParse({ id: "a", name: "n" }).success);
  assert.ok(!DocInput.safeParse({ id: "a", name: "n", text: "w", data: "eHk=" }).success);
});
test("two documents never share a name; the same documents in any order are the same", () => {
  const docs = [{ id: "1", name: "Report.pdf", text: "a" }, { id: "2", name: "report.pdf", text: "b" }];
  assert.deepEqual(docRefs(docs).map((d) => d.name), ["Report.pdf", "report.pdf (2)"]);
  assert.ok(sameDocs(docRefs(docs), docRefs([...docs].reverse())));
  assert.ok(!sameDocs(docRefs(docs), docRefs(docs.slice(1))));
  assert.ok(sameDocs(undefined, []));
});
test("each is read once, a known one not again, a failed one is said without its error", async () => {
  const docs = [{ id: "1", name: "a.txt", text: "words" }, { id: "2", name: "b.txt", text: "bad" }, { id: "3", name: "p.png", data: "eHk=" }, { id: "4", name: "scan.pdf", data: "eHl6" }];
  const seen: string[] = [], refs = docRefs(docs);
  const first = await extractDocs(docs, refs, [], read(seen));
  assert.deepEqual(first.documents.map((d) => d.sourceId), ["1", "3"]);
  assert.deepEqual(first.warnings, ["b.txt: could not be read.", "scan.pdf: this PDF is a scan and could not be read. Add its pages as pictures."]);
  assert.deepEqual(seen, ["text a.txt", "text b.txt", "file p.png 2", "file scan.pdf 3"]);
  seen.length = 0;
  const again = await extractDocs(docs.slice(0, 1), refs.slice(0, 1), first.documents, read(seen));
  assert.equal(again.documents.length, 1); assert.deepEqual(seen, []);
});
test("a finding is tied to the documents it names or repeats", () => {
  const a: StoredDoc = { ...facts("Report.pdf", "Officers arrived at nine in the evening"), sourceId: "1" }, b: StoredDoc = { ...facts("Coroner.pdf", "The cause of death was a single wound"), sourceId: "2" };
  assert.deepEqual(backing("Per report.pdf page 2", [a, b]), ["1"]);
  assert.deepEqual(backing("It says the cause of death was a single wound.", [a, b]), ["2"]);
  assert.deepEqual(backing("Something else", [a, b]), []);
  assert.deepEqual(backing("Something else", [a]), ["1"]);
});
test("people, claims and research from whatever was stored", () => {
  const research = { caseStatus: "charged", caseNumbers: ["CR-1", 4], courtRecords: ["State v. Doe", { caseName: "Doe appeal", url: "https://example.org/a" }, 7], keyCitations: ["News, https://example.org/n."], personProfiles: [{ name: "Daniel Doe", isPublicFigure: false, isDeceased: false, newsCoverage: "local" }, { name: "Pat Roe", isDeceased: true }] };
  const r = researchView(research);
  assert.deepEqual(r.caseNumbers, ["CR-1"]); assert.equal(r.courtRecords.length, 2); assert.equal(r.courtRecords[1].url, "https://example.org/a");
  assert.equal(r.sources[0].url, "https://example.org/n");
  const p = peopleView({ entities: [{ name: "daniel doe", role: "suspect", allegations: ["x"] }], claims: [{ text: "He did", line: 1, type: "fact" }], locations: ["Ohio"] }, research, (line) => ({ line }));
  assert.deepEqual(p.list.map((x) => [x.name, x.role, x.publicFigure, x.deceased]), [["daniel doe", "suspect", false, false], ["Pat Roe", "other", false, true]]);
  assert.equal(p.claims[0].line, 1);
  assert.deepEqual(peopleView(null, null, () => ({})), { list: [], claims: [], locations: [], dates: [] });
  assert.deepEqual(researchView("x").sources, []);
});
