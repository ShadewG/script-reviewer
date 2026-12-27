import test from "node:test";
import assert from "node:assert/strict";
import { shown, unchecked } from "../lib/unchecked";

const done = (more: object) => ({ status: "completed", verdict: "borderline", riskScore: 50, legalFlags: [{ text: "a" }], youtubeFlags: [], ...more });

test("each crash leaves a check with no verdict", () => {
  assert.deepEqual(unchecked(done({ synthesis: { summary: "Synthesis stage encountered an error. Review." } })), ["Summary"]);
  assert.deepEqual(unchecked(done({ legalFlags: [{ text: "LEGAL REVIEW STAGE FAILED" }] })), ["Legal wording"]);
  assert.deepEqual(unchecked(done({ analysisWarnings: ["YouTube policy stage degraded: x"] })), ["YouTube rules"]);
  assert.deepEqual(unchecked(done({ legalFlags: [], analysisWarnings: ["Fact-check stage degraded: x"] })), ["Facts"]);
  assert.equal(shown(done({ legalFlags: [{ text: "LEGAL REVIEW STAGE FAILED" }] })).verdict, null);
});
test("no check shows a verdict or score; a fallback or a lesser failed step still counts as checked", () => {
  for (const w of ["Legal review fallback: GPT only.", "Fact-check stage degraded: x", "Supplemental document warning: x"])
  {
    const s = shown(done({ analysisWarnings: [w], synthesis: { summary: "Fine.", verdict: "borderline", riskScore: 50 } }));
    assert.deepEqual([s.verdict, s.riskScore, (s as { synthesis?: unknown }).synthesis, s.notChecked], [null, null, { summary: "Fine.", verdict: null, riskScore: null }, []]);
  }
  assert.deepEqual(unchecked({ status: "failed", analysisWarnings: ["YouTube policy stage degraded: x"] }), []);
});
