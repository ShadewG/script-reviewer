import { fromMachine } from "@/lib/auth/machine";
import { prisma } from "@/lib/db";
import { runPipeline } from "@/lib/pipeline/orchestrator";
import type { CaseMetadata, FactCheckReport, LegalFlag, PolicyFlag, StageUpdate, SynthesisReport } from "@/lib/pipeline/types";
import { placeFlag, type StoredSegment } from "@/lib/run-lines";
import { flagKey } from "@/lib/flag-key";
import { processDocumentText } from "@/lib/documents/process";
import { processUploadedDocuments } from "@/lib/documents/upload";
import { backing, extractDocs, type DocRef, type RunDoc, type StoredDoc } from "@/lib/run-documents";
import { researchView, peopleView } from "@/lib/run-report";
import { notCheckedText, shown, unchecked } from "@/lib/unchecked";

/** R-8202: Script Shield runs started from FOIA Sorter's Script tab. Only for a service on this machine with its own token
 *  (SCRIPT_SHIELD_RUNS_TOKEN); FOIA Sorter decides which person may start or read a run. No token set = off. */
export const NONE = { "Cache-Control": "private, no-store" };
export const refused = (req: Request): Response | null =>
  fromMachine(req, process.env.SCRIPT_SHIELD_RUNS_TOKEN) ? null : Response.json({ error: "bad_token" }, { status: 401, headers: NONE });

export interface SourceMeta { hash: string; kind: "script" | "cut"; by: string | null; mode: "full" | "legal_only" | "monetization_only"; segments: StoredSegment[]; docs?: DocRef[] }

/** The steps as a person reads them, in the order they finish, with the pipeline's own stage number. */
const STEPS: [number, string][] = [[0, "Read the script"], [2, "YouTube rules"], [3, "Case research and facts"], [1, "Legal wording"], [4, "Summary"]];
const g = globalThis as unknown as { _runs?: Map<string, Map<number, string>> };
/** Runs alive in this process. One that says "processing" but is not here was cut off by a restart. */
export const alive = (g._runs ??= new Map());
export const MAX_ALIVE = 3;
/** The token may touch only reviews FOIA Sorter started. */
export const ours = (sourceKey: string | null | undefined): boolean => !!sourceKey?.startsWith("sorter:");

export interface Dismissal { key: string; reason: string; note?: string; at: number; userId?: string; displayName?: string }
export interface LineEdit { lineNumber: number; originalText: string; newText: string; verdict: string; timestamp: number; userId?: string; displayName?: string }
export const dismissals = (r: { dismissedFlags: unknown }) => (Array.isArray(r.dismissedFlags) ? r.dismissedFlags : []) as Dismissal[];
export const lineEdits = (r: { scriptEdits: unknown }) => (Array.isArray(r.scriptEdits) ? r.scriptEdits : []) as LineEdit[];

/** The documents' own step, before the pipeline's stage 0. */
const DOCS_STEP = -1;
export const storedDocs = (r: { supplementalDocs: unknown }) => (Array.isArray(r.supplementalDocs) ? r.supplementalDocs : []) as StoredDoc[];

export interface Evidence { docs: RunDoc[]; refs: DocRef[]; known: StoredDoc[] }

/** The facts are saved on the review before the checks start: the pipeline reads them, and its warnings, from there. */
async function readDocuments(id: string, steps: Map<number, string>, e: Evidence) {
  steps.set(DOCS_STEP, "running");
  const { documents, warnings } = await extractDocs(e.docs, e.refs, e.known, { text: processDocumentText, files: processUploadedDocuments });
  await prisma.review.update({ where: { id }, data: { supplementalDocs: documents as never, analysisWarnings: warnings as never } });
  steps.set(DOCS_STEP, documents.length ? "complete" : "error");
}

export function begin(id: string, script: string, metadata: CaseMetadata, evidence?: Evidence) {
  const steps = new Map<number, string>();
  alive.set(id, steps);
  const onProgress = (u: StageUpdate) => { steps.set(u.stage, u.status); };
  void (async () => {
    if (evidence?.docs.length) await readDocuments(id, steps, evidence);
    await runPipeline(id, script, metadata, onProgress);
  })()
    .catch((err) => prisma.review.update({ where: { id }, data: { status: "failed", error: err instanceof Error ? err.message : "Pipeline failed" } }))
    .catch((err) => console.error("[runs]", id, err instanceof Error ? err.message : err))
    .finally(() => alive.delete(id));
}

type Row = NonNullable<Awaited<ReturnType<typeof prisma.review.findUnique>>>;
const meta = (r: Row) => r.sourceMeta as unknown as SourceMeta;

/** R-3034: what a list says about a finished check: how many lines have an open legal or YouTube finding or a
 *  contradicted fact. A finding with no line counts as one. null: not finished, or a step crashed. */
export function riskyLines(r: Pick<Row, "status" | "synthesis" | "legalFlags" | "youtubeFlags" | "factCheckData" | "dismissedFlags" | "analysisWarnings">): number | null {
  const report = r.synthesis as unknown as SynthesisReport | null;
  if (r.status !== "completed" || !report || unchecked(r).length) return null;
  const gone = new Set(dismissals(r).map((d) => d.key));
  const open = [
    ...((r.legalFlags ?? report.legalFlags ?? []) as unknown as LegalFlag[]).filter((f) => !gone.has(flagKey("legal", f.line, f.text))),
    ...((r.youtubeFlags ?? report.policyFlags ?? []) as unknown as PolicyFlag[]).filter((f) => !gone.has(flagKey("policy", f.line, f.text))),
    ...((r.factCheckData as unknown as FactCheckReport | null)?.findings ?? []).filter((f) => f.verdict === "contradicted"),
  ] as { line?: number }[];
  return new Set(open.map((f, i) => f.line ?? `whole ${i}`)).size;
}

export function summary(r: Row) {
  const steps = alive.get(r.id), cut = r.status === "processing" && !steps;
  const v = shown(r);
  return {
    notChecked: v.notChecked, riskyLines: riskyLines(r),
    id: r.id, sourceKey: r.sourceKey, kind: meta(r)?.kind ?? null, mode: meta(r)?.mode ?? null, textHash: meta(r)?.hash ?? null,
    title: r.scriptTitle, by: meta(r)?.by ?? null, startedAt: r.createdAt, updatedAt: r.updatedAt,
    status: r.status === "completed" ? "done" : r.status === "failed" || cut ? "failed" : "running",
    error: r.status === "failed" ? r.error ?? "The check failed." : cut ? "The check was cut off by a restart. Run it again." : null,
    verdict: v.verdict, riskScore: v.riskScore,
    /* before anyone's dismissals (null until the first one): FOIA Sorter's list shows these */
    originalRiskScore: v.originalRiskScore, originalVerdict: v.originalVerdict,
  };
}

export function detail(r: Row) {
  const base = summary(r), m = meta(r), report = r.synthesis as unknown as SynthesisReport | null, steps = alive.get(r.id);
  const progress = (m?.docs?.length ? [[DOCS_STEP, "Read the documents"] as [number, string], ...STEPS] : STEPS).map(([n, name]) => ({ name, status: base.status === "done" ? "complete" : steps?.get(n) ?? "pending" }));
  if (base.status !== "done" || !report) return { ...base, progress, result: null };
  const place = (f: { line?: number; text?: string }) => placeFlag(r.scriptText, m?.segments ?? [], f);
  /* The pipeline finishes with a made-up middle score when one of these two steps fails. Say it, so nobody reads that as a pass. */
  const lines = r.scriptText.split("\n");
  /* a finding the person can act on: its name for dismissals, and the script line it is about */
  const act = (kind: "legal" | "policy", f: { line?: number; text: string }) => ({
    key: flagKey(kind, f.line, f.text), line: f.line ?? null, lineText: typeof f.line === "number" ? lines[f.line - 1] ?? null : null });
  const all = (r.legalFlags ?? report.legalFlags ?? []) as unknown as LegalFlag[], failedLegal = (f: LegalFlag) => f.text === "LEGAL REVIEW STAGE FAILED";
  const notChecked = unchecked(r);
  const legal = all.filter((f) => !failedLegal(f)).map((f) => ({
    type: "legal" as const, ...place(f), ...act("legal", f), text: f.text, severity: f.severity, reason: f.reasoning, rewrite: f.saferRewrite || null,
    person: f.person || null, risk: f.riskType, law: f.stateCitation || null, needsLawyer: !!f.counselReview, confidence: f.confidence }));
  const youtube = ((r.youtubeFlags ?? report.policyFlags ?? []) as unknown as PolicyFlag[]).map((f) => ({
    type: "youtube" as const, ...place(f), ...act("policy", f), text: f.text, severity: f.severity, reason: f.reasoning, rewrite: f.saferRewrite || null,
    policy: f.policyName, category: f.category, impact: f.impact }));
  const read = storedDocs(r);
  const facts = ((r.factCheckData as unknown as FactCheckReport | null)?.findings ?? []).map((f) => ({
    type: "fact" as const, ...place({ line: f.line, text: f.claim }), text: f.claim, verdict: f.verdict, confidence: f.confidence,
    reason: f.evidence, basis: f.basis, rewrite: f.suggestedRewrite || null,
    ...(f.basis === "documents" && read.length ? { documents: backing(f.evidence ?? "", read) } : {}) }));
  /* every document given to this check; one that could not be read says so */
  const documents = (m?.docs ?? []).map((ref) => {
    const d = read.find((x) => x.sourceId === ref.id);
    return d ? { id: ref.id, name: ref.name, type: d.docType, summary: d.summary,
      facts: (d.verifiableFacts ?? []).map((f) => ({ claim: f.claim, source: f.source, confidence: f.confidence })),
      quotes: (d.quotes ?? []).map((q) => ({ text: q.text, speaker: q.speaker, page: q.page ?? null })) }
      : { id: ref.id, name: ref.name, failed: true, type: null, summary: null, facts: [], quotes: [] };
  });
  const edit = (e: { line?: number; original: string; suggested: string; reason: string }) => ({ ...place({ line: e.line, text: e.original }), original: e.original, suggested: e.suggested, reason: e.reason });
  return { ...base, progress, result: {
    notChecked,
    dismissed: dismissals(r).map((d) => ({ key: d.key, reason: d.reason, note: d.note ?? null, by: d.displayName ?? null, at: d.at })),
    originalRiskScore: base.originalRiskScore, originalVerdict: base.originalVerdict,
    edits: lineEdits(r).map((e) => ({ line: e.lineNumber, before: e.originalText, after: e.newText, verdict: e.verdict, by: e.displayName ?? null, at: e.timestamp })),
    summary: notChecked.length ? notCheckedText(notChecked) : report.summary, dashboard: notChecked.length ? {} : report.riskDashboard, flags: [...legal, ...youtube, ...facts],
    mustFix: (report.criticalEdits ?? []).map(edit), shouldFix: (report.recommendedEdits ?? []).map(edit),
    /* the optional details it was checked with, so the Script page can show them again in any browser */
    details: { videoTitle: r.videoTitle && r.videoTitle !== r.scriptTitle ? r.videoTitle : "", thumbnailDesc: r.thumbnailDesc ?? "",
      footageTypes: Array.isArray(r.footageTypes) ? (r.footageTypes as string[]) : [] },
    documents, people: peopleView(r.parsedEntities, r.researchData, (line, text) => place({ line, text })), research: researchView(r.researchData),
    context: report.edsaChecklist ?? [], warnings: (r.analysisWarnings as string[] | null) ?? report.analysisWarnings ?? [] } };
}
