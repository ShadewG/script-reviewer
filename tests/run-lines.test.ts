import test from "node:test";
import assert from "node:assert/strict";
import { placeFlag, textHash, toScript } from "../lib/run-lines";

const segs = [
  { id: "a", text: "Daniel walked in.\n\nHe “killed” her,  police say.", start_s: 0, end_s: 4 },
  { id: "empty", text: "  " },
  { id: "long", text: "This is a sentence that goes on for a while. ".repeat(12) + "He is a murderer." , start_s: 4, end_s: 40 },
  { id: "c", text: "The court heard the case.", start_s: 40, end_s: 44 },
];
const { script, segments } = toScript(segs);

test("a line never holds two segments and every line has one", () => {
  const n = script.split("\n").length, seen = segments.flatMap((s) => Array.from({ length: s.lines[1] - s.lines[0] + 1 }, (_, i) => s.lines[0] + i));
  assert.deepEqual(seen, Array.from({ length: n }, (_, i) => i + 1));
  assert.deepEqual(segments.map((s) => s.id), ["a", "long", "c"]);
  assert.ok(segments[1].lines[1] > segments[1].lines[0], "the long one is split");
});
test("exact words are found, also with other quote marks, and come back as they stand in the script", () => {
  assert.deepEqual(placeFlag(script, segments, { line: 1, text: '"He "killed" her, police say."' }), { segmentId: "a", quote: "He “killed” her, police say.", segmentText: "Daniel walked in. He “killed” her, police say.", start_s: 0, end_s: 4 });
});
test("a wrong line number still lands on the right segment", () => {
  assert.equal(placeFlag(script, segments, { line: 1, text: "He is a murderer." }).segmentId, "long");
});
test("words that are not there give the line's segment and no quote", () => {
  const p = placeFlag(script, segments, { line: script.split("\n").length, text: "Something the model made up" });
  assert.equal(p.segmentId, "c"); assert.equal(p.quote, null);
});
test("nothing to point at gives no segment", () => {
  assert.deepEqual(placeFlag(script, segments, { text: "Missing context" }), { segmentId: null, quote: null, segmentText: null, start_s: null, end_s: null });
});
test("a quote that runs over a split inside one segment is found", () => {
  const long = script.split("\n").slice(segments[1].lines[0] - 1, segments[1].lines[0] + 1);
  const q = long[0].slice(-20) + " " + long[1].slice(0, 20);
  assert.equal(placeFlag(script, segments, { line: segments[1].lines[0], text: q }).quote, q);
});
test("the hash follows the words, not the spaces, ids or times", () => {
  assert.equal(textHash([{ text: " a  b " }, { text: "" }, { text: "c" }]), textHash([{ text: "a b" }, { text: "c\n" }]));
  assert.notEqual(textHash([{ text: "a b" }]), textHash([{ text: "a c" }]));
});
