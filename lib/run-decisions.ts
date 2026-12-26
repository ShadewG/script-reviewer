import { z } from "zod";
import { prisma } from "@/lib/db";
import { computeAdjustedScore } from "@/lib/dismiss-score";
import { flagKey } from "@/lib/flag-key";
import type { LegalFlag, PolicyFlag, SynthesisReport } from "@/lib/pipeline/types";
import { dismissals, lineEdits, NONE, ours, refused, type Dismissal, type LineEdit } from "@/lib/runs";

/** R-3034: a reviewer's decisions on a check started by FOIA Sorter. FOIA Sorter checks who may do it and says who did;
 *  here the token, this machine only, and only reviews whose sourceKey starts with "sorter:". */

export const REASONS = ["Accepted risk", "Already addressed", "False positive", "Cleared by counsel", "Verified by evidence"] as const;
export const By = z.object({ name: z.string().trim().min(1).max(100), id: z.string().trim().min(1).max(100) });
export type Person = z.infer<typeof By>;
export const no = (status: number, error: string, detail?: string) => Response.json({ error, detail }, { status, headers: NONE });

type Row = NonNullable<Awaited<ReturnType<typeof prisma.review.findUnique>>>;

/** The token check, the body, and the finished Sorter review it is about. */
export async function open<T>(req: Request, params: Promise<{ id: string }>, shape: z.ZodType<T>): Promise<{ stop: Response } | { body: T; row: Row }> {
  const stop = refused(req);
  if (stop) return { stop };
  const got = shape.safeParse(await req.json().catch(() => null));
  if (!got.success) return { stop: no(400, "bad_request", got.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")) };
  const row = await prisma.review.findUnique({ where: { id: (await params).id } });
  if (!row || !ours(row.sourceKey)) return { stop: no(404, "not_found") };
  if (row.status !== "completed" || !row.synthesis) return { stop: no(409, "not_done", "This check has not finished.") };
  return { body: got.data, row };
}

function flags(r: Row) {
  const report = r.synthesis as unknown as SynthesisReport;
  return {
    legal: ((report.legalFlags ?? r.legalFlags) as unknown as LegalFlag[] | null) ?? [],
    policy: ((report.policyFlags ?? r.youtubeFlags) as unknown as PolicyFlag[] | null) ?? [],
  };
}

/** The legal or YouTube finding with this name. */
export function findFlag(r: Row, key: string) {
  const { legal, policy } = flags(r);
  const l = legal.find((f) => flagKey("legal", f.line, f.text) === key);
  if (l) return { kind: "legal" as const, flag: l };
  const p = policy.find((f) => flagKey("policy", f.line, f.text) === key);
  return p ? { kind: "youtube" as const, flag: p } : null;
}

export const lineOf = (r: Row, line: number | undefined): string | null => (typeof line === "number" ? r.scriptText.split("\n")[line - 1] ?? null : null);

/** The new dismissals and score, in the columns the signed-in results page reads. */
function scored(r: Row, dismissed: Dismissal[]) {
  const originalRiskScore = r.originalRiskScore ?? r.riskScore ?? 0;
  const originalVerdict = r.originalVerdict ?? r.verdict ?? "borderline";
  const { legal, policy } = flags(r);
  const { riskScore, verdict } = dismissed.length
    ? computeAdjustedScore(originalRiskScore, legal, policy, new Set(dismissed.map((d) => d.key)), flagKey)
    : { riskScore: originalRiskScore, verdict: originalVerdict };
  return { dismissedFlags: dismissed as never, originalRiskScore, originalVerdict, riskScore, verdict };
}

/** Change one review with its row held, so two people never overwrite each other. null = nothing to change. */
export async function change(id: string, make: (r: Row) => { dismissed?: Dismissal[]; edits?: LineEdit[] } | null): Promise<Row> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${id} FOR UPDATE`;
    const r = (await tx.review.findUnique({ where: { id } })) as Row;
    const got = make(r);
    if (!got) return r;
    return tx.review.update({ where: { id }, data: {
      ...(got.dismissed ? scored(r, got.dismissed) : {}),
      ...(got.edits ? { scriptEdits: got.edits as never } : {}) } });
  });
}

/** Dismiss one finding (the first press counts) or restore it. */
export function dismiss(r: Row, key: string, by: Person, reason: string, note?: string): Dismissal[] | null {
  const have = dismissals(r);
  return have.some((d) => d.key === key) ? null : [...have, { key, reason, note: note || undefined, at: Date.now(), userId: by.id, displayName: by.name }];
}
export function restore(r: Row, key: string): Dismissal[] | null {
  const have = dismissals(r), left = have.filter((d) => d.key !== key);
  return left.length === have.length ? null : left;
}

/** Accept a tested line: one edit per line, and as on the results page the line's old flags count as addressed. */
export function accept(r: Row, lineNumber: number, originalText: string, newText: string, verdict: string, by: Person) {
  const have = lineEdits(r);
  if (have.some((e) => e.lineNumber === lineNumber && e.newText === newText)) return null;
  const edits = [...have.filter((e) => e.lineNumber !== lineNumber), { lineNumber, originalText, newText, verdict, timestamp: Date.now(), userId: by.id, displayName: by.name }];
  const { legal, policy } = flags(r), done = dismissals(r);
  const keys = [...legal.filter((f) => f.line === lineNumber).map((f) => flagKey("legal", f.line, f.text)),
    ...policy.filter((f) => f.line === lineNumber).map((f) => flagKey("policy", f.line, f.text))];
  const more = [...new Set(keys)].filter((k) => !done.some((d) => d.key === k))
    .map((key) => ({ key, reason: "Already addressed", at: Date.now(), userId: by.id, displayName: by.name }));
  return { edits, ...(more.length ? { dismissed: [...done, ...more] } : {}) };
}

/** A paid call asked twice at once (a double press) is made once. */
const g = globalThis as unknown as { _once?: Map<string, Promise<unknown>>; _tested?: Map<string, string> };
const flying = (g._once ??= new Map());
export function once<T>(key: string, make: () => Promise<T>): Promise<T> {
  const have = flying.get(key) as Promise<T> | undefined;
  if (have) return have;
  const p = make().finally(() => flying.delete(key));
  flying.set(key, p);
  return p;
}
/** Lines tested in this process, so only a tested wording can be accepted. */
export const tested = (g._tested ??= new Map());
export const testedKey = (id: string, line: number, text: string) => JSON.stringify([id, line, text]);
