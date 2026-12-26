import { test } from "node:test";
import assert from "node:assert/strict";
import { asStored, matchOf } from "../lib/run-older";

const long = "The officers arrived at the house early in the morning. ".repeat(20), id = "a".repeat(30);

test("only the same document or the same whole text counts", () => {
  assert.equal(matchOf({ sourceUrl: `https://docs.google.com/document/d/${id}/edit`, scriptText: "x" }, [id], []), "doc");
  assert.equal(matchOf({ sourceUrl: null, scriptText: long.replaceAll(". ", ".\n") }, [], [asStored(long)]), "text");
  assert.equal(matchOf({ sourceUrl: null, scriptText: `${long} More.` }, [id], [asStored(long)]), null);
  assert.equal(matchOf({ sourceUrl: null, scriptText: "INTRO" }, [], ["INTRO"]), null);
});
