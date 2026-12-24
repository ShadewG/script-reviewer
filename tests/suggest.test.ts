// node --import tsx --test tests/suggest.test.ts
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { suggestFromScript } from "../lib/suggest";

const dir = mkdtempSync(path.join(tmpdir(), "suggest-"));
function fake(name: string, body: string) {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}

test("passes the answer through and reads a script once", async () => {
  const count = path.join(dir, "count");
  const python = fake("ok", `cat >/dev/null; echo x >> ${count}; echo '{"status":"ready","state":"Ohio","state_why":"w","case_status":"","status_why":"Not certain."}'`);
  const [a, b] = await Promise.all([suggestFromScript("one", python, dir), suggestFromScript("one", python, dir)]);
  assert.equal(a.state, "Ohio");
  assert.equal(a.case_status, "");
  assert.deepEqual(a, b);
  assert.equal((await import("node:fs")).readFileSync(count, "utf8"), "x\n");
});

test("gives the service's secrets to nobody and fails closed", async () => {
  process.env.MADE_UP_SECRET = "made-up";
  const python = fake("env", `cat >/dev/null; [ -z "$MADE_UP_SECRET" ] || exit 1; echo nonsense`);
  const out = await suggestFromScript("two", python, dir);
  assert.deepEqual([out.status, out.state, out.case_status], ["failed", "", ""]);
  assert.equal((await suggestFromScript("three", path.join(dir, "absent"), dir)).status, "failed");
});
