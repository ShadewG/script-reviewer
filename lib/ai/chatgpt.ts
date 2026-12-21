/**
 * Every model call through the ChatGPT account via `codex exec` (no per-call cost).
 * Same route and behaviour as the FOIA Sorter's llm.py: standalone codex binary, CODEX_HOME per account,
 * model gpt-6-sol with gpt-6-astra when the account says model_not_found, prompt on stdin,
 * --output-schema for JSON answers, live web search for research calls.
 *
 * SCRIPT_SHIELD_AI=chatgpt (default) | openrouter. Under chatgpt nothing ever falls back to paid OpenRouter:
 * a call that fails on the main account is retried once on the backup account, then it throws.
 */
import { spawn } from "child_process";
import { existsSync } from "fs";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "fs/promises";
import os from "os";
import path from "path";
import type { AITextResult } from "./shared";

export type AIRoute = "chatgpt" | "openrouter";

export function aiRoute(): AIRoute {
  return (process.env.SCRIPT_SHIELD_AI || "").trim().toLowerCase() === "openrouter"
    ? "openrouter"
    : "chatgpt";
}

export function useChatGPT(): boolean {
  return aiRoute() === "chatgpt";
}

const env = (k: string) => process.env[k] || "";
const accountsDir = () => path.join(os.homedir(), ".codex-accounts");
export const chatGptModel = () => env("SCRIPT_SHIELD_MODEL") || "gpt-6-sol";
const fallbackModel = () => env("SCRIPT_SHIELD_FALLBACK_MODEL") || "gpt-6-astra";
const mainHome = () => env("SCRIPT_SHIELD_CODEX_HOME") || path.join(accountsDir(), "codex-4");
const backupHomes = () =>
  (env("SCRIPT_SHIELD_CODEX_BACKUPS") || path.join(accountsDir(), "codex-3"))
    .split(",")
    .filter((h) => h && h !== mainHome() && existsSync(path.join(h, "auth.json")));
// The standalone Codex, not whichever "codex" is first on PATH (old npm copies are refused gpt-6-sol).
function codexBin(): string {
  if (env("SCRIPT_SHIELD_CODEX_BIN")) return env("SCRIPT_SHIELD_CODEX_BIN");
  const standalone = path.join(os.homedir(), ".local", "bin", "codex");
  return existsSync(standalone) ? standalone : "codex";
}

// What Codex needs from the environment; API keys and database settings stay out of it.
const ENV_KEEP = ["PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR", "SSL_CERT_FILE", "SSL_CERT_DIR",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"];
function codexEnv(home: string): NodeJS.ProcessEnv {
  const out = {} as NodeJS.ProcessEnv;
  for (const k of ENV_KEEP) { const v = process.env[k]; if (v !== undefined) out[k] = v; }
  out.CODEX_HOME = home;
  return out;
}

/** OpenAI structured output wants every object closed and every property required. */
export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (schema && typeof schema === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema)) out[k] = strictSchema(v);
    if (out.type === "object") {
      if (out.additionalProperties === undefined) out.additionalProperties = false;
      out.required = Object.keys((out.properties as object) || {});
    }
    return out;
  }
  return schema;
}

// A few calls at a time, so a burst of checks does not start dozens of codex processes.
let running = 0;
const queue: Array<() => void> = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  const max = Number(env("SCRIPT_SHIELD_AI_PARALLEL")) || 3;
  if (running >= max) await new Promise<void>((r) => queue.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    queue.shift()?.();
  }
}

function logCall(entry: Record<string, unknown>): void {
  // One line per call, never the prompt text.
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  console.log(`[ai-chatgpt] ${line}`);
  const file = env("SCRIPT_SHIELD_AI_LOG");
  if (file) appendFile(file, line + "\n").catch(() => undefined);
}

function runCodex(cmd: string[], input: string, home: string, timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    const child = spawn(cmd[0], cmd.slice(1), { env: codexEnv(home), stdio: ["pipe", "pipe", "pipe"] });
    const finish = (extra = "") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ stdout, stderr: stderr + extra });
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish("\ncodex timed out");
    }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => finish(`\n${e.message}`));
    child.on("close", () => finish());
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

export interface ChatGPTOptions {
  system: string;
  prompt: string;
  label: string;
  /** JSON object answer wanted. With `schema` the answer is forced to it (--output-schema). */
  json?: boolean;
  schema?: object;
  /** Live web search (research calls). */
  search?: boolean;
  /** Images as base64 (jpeg/png). */
  images?: Array<{ base64: string; mediaType?: string }>;
  effort?: "low" | "medium" | "high";
  timeoutMs?: number;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function composePrompt(system: string, prompt: string, json?: boolean): string {
  return [
    "Answer from the instructions and material below only. Do not run commands or read files.",
    `=== INSTRUCTIONS ===\n${system}`,
    `=== REQUEST ===\n${prompt}`,
    json ? "Reply with one valid JSON value only, no markdown fences, no text around it." : "",
  ].filter(Boolean).join("\n\n");
}

export async function callChatGPT(opts: ChatGPTOptions): Promise<AITextResult> {
  return slot(async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "script-shield-ai-"));
    try {
      const outFile = path.join(tmp, "answer.txt");
      const imageFiles: string[] = [];
      for (const [i, img] of (opts.images ?? []).entries()) {
        const f = path.join(tmp, `img${i}.${(img.mediaType || "image/jpeg").includes("png") ? "png" : "jpg"}`);
        await writeFile(f, Buffer.from(img.base64, "base64"));
        imageFiles.push(f);
      }
      let schemaFile: string | null = null;
      if (opts.schema) {
        schemaFile = path.join(tmp, "schema.json");
        await writeFile(schemaFile, JSON.stringify(strictSchema(opts.schema)));
      }
      const input = composePrompt(opts.system, opts.prompt, opts.json || !!opts.schema);
      const homes = [mainHome(), ...backupHomes()];
      const retryMs = env("SCRIPT_SHIELD_CODEX_RETRY_MS") === "" ? 5000 : Number(env("SCRIPT_SHIELD_CODEX_RETRY_MS"));
      let model = chatGptModel();
      const refused = new Set<string>();
      let tries = 2; // the main account, then once on the backup
      let attempt = 0;
      let last = "";
      while (attempt < tries) {
        const home = homes[attempt % homes.length];
        attempt++;
        // No shell: the prompt carries untrusted script and document text.
        const cmd = [codexBin(), "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-C", tmp,
          "-m", model, "-c", `model_reasoning_effort="${opts.effort ?? "medium"}"`, "-c", "features.shell_tool=false",
          "-o", outFile];
        if (schemaFile) cmd.push("--output-schema", schemaFile);
        for (const f of imageFiles) cmd.push("-i", f);
        if (opts.search) cmd.push("-c", 'web_search="live"');
        cmd.push("-");
        await rm(outFile, { force: true });
        const started = Date.now();
        const proc = await runCodex(cmd, input, home, opts.timeoutMs ?? 900_000);
        const seconds = Math.round((Date.now() - started) / 100) / 10;
        const text = existsSync(outFile) ? (await readFile(outFile, "utf8")).trim() : "";
        const failed = !text || (!!schemaFile && !isJson(text));
        if (!failed) {
          logCall({ label: opts.label, ok: true, seconds, model, account: path.basename(home),
            search: !!opts.search, images: imageFiles.length, prompt_chars: input.length });
          return { text, model };
        }
        last = ((proc.stderr || "") + (proc.stdout || "")).slice(-600);
        logCall({ label: opts.label, ok: false, seconds, model, account: path.basename(home), error: last.slice(-300) });
        if (last.includes("model_not_found")) {
          refused.add(home);
          if (homes.every((h) => refused.has(h)) && model !== fallbackModel()) {
            model = fallbackModel(); // every account refused it: no point waiting
            tries = Math.max(tries, attempt + 1);
            continue;
          }
        }
        if (attempt < tries) await wait(retryMs * attempt);
      }
      throw new Error(`ChatGPT call failed (${opts.label}): ${last.slice(-300)}`);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
}

function isJson(s: string): boolean {
  try { JSON.parse(s); return true; } catch { return false; }
}

/** Chat history as one prompt. The answer comes back whole; callers that stream get it as one chunk. */
export async function* streamChatGPTMessages(
  systemPrompt: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>
): AsyncGenerator<string> {
  const transcript = messages
    .map((m) => `${m.role === "user" ? "USER" : "ASSISTANT"}: ${m.content}`)
    .join("\n\n");
  const res = await callChatGPT({
    system: systemPrompt,
    prompt: `${transcript}\n\nWrite the next ASSISTANT reply only.`,
    label: "chat",
  });
  yield res.text;
}
