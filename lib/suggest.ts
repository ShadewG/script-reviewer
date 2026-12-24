import { spawn } from "node:child_process";

export type Suggestion = {
  status: "ready" | "failed" | "busy";
  state: string;
  state_why: string;
  case_status: string;
  status_why: string;
};

const FAILED: Suggestion = { status: "failed", state: "", state_why: "", case_status: "", status_why: "" };
const SORTER = process.env.SHIELD_SORTER_DIR || "/opt/apps/foia-sorter-cli";
const done = new Map<string, Promise<Suggestion>>();
let running = 0;

/**
 * The FOIA Sorter's own Script Shield suggestion (va_draft/shield_suggest.py), so both places decide the same way.
 * It runs on the ChatGPT account and gets none of this service's secrets.
 */
export function suggestFromScript(script: string, python = `${SORTER}/venv/bin/python`, cwd = SORTER): Promise<Suggestion> {
  const known = done.get(script);
  if (known) return known;
  if (running >= 2) return Promise.resolve({ ...FAILED, status: "busy" });
  running++;
  const result = new Promise<Suggestion>((resolve) => {
    const child = spawn(python, ["-m", "va_draft.shield_suggest"], {
      cwd,
      env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: process.env.HOME || "", NODE_ENV: "production" },
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 560_000,
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", () => resolve(FAILED));
    child.stdin.on("error", () => resolve(FAILED));
    child.on("close", () => {
      try {
        const data = JSON.parse(out.trim().split("\n").pop() || "");
        resolve(data.status === "ready" ? data : FAILED);
      } catch {
        resolve(FAILED);
      }
    });
    child.stdin.end(JSON.stringify({ text: script }));
  }).then((data) => {
    running--;
    if (data.status !== "ready") done.delete(script);
    else if (done.size > 50) done.delete(done.keys().next().value as string);
    return data;
  });
  done.set(script, result);
  return result;
}
