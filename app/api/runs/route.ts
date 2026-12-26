import { z } from "zod";
import { prisma } from "@/lib/db";
import { textHash, toScript } from "@/lib/run-lines";
import { alive, begin, MAX_ALIVE, NONE, ours, refused, storedDocs, summary, type SourceMeta } from "@/lib/runs";
import { unchecked } from "@/lib/unchecked";
import { DocInput, docRefs, MAX_DOC_CHARS, sameDocs } from "@/lib/run-documents";

export const dynamic = "force-dynamic";

const FOOTAGE_TYPES = ["Bodycam", "911 Calls", "Court Footage", "Interrogation", "Surveillance", "News Clips", "Photos", "Reenactment"] as const;
const Body = z.object({
  sourceKey: z.string().regex(/^sorter:[a-z0-9:_-]{1,93}$/i),
  kind: z.enum(["script", "cut"]),
  title: z.string().trim().min(1).max(200),
  state: z.string().trim().min(2).max(60),
  caseStatus: z.enum(["convicted", "charged", "suspect", "acquitted", "unsolved"]),
  hasMinors: z.boolean().default(false),
  mode: z.enum(["full", "legal_only", "monetization_only"]).default("full"),
  by: z.string().max(100).nullish(),
  again: z.boolean().default(false), // true = run even when the same text was already checked
  segments: z.array(z.object({ id: z.string().min(1).max(100), text: z.string().max(20_000), start_s: z.number().min(0).nullish(), end_s: z.number().min(0).nullish() })).min(1).max(5000),
  documents: z.array(DocInput).max(30).default([]), // supporting documents (R-3034)
  /* the standalone form's optional fields (R-3034) */
  videoTitle: z.string().trim().max(200).default(""),
  thumbnailDesc: z.string().trim().max(500).default(""),
  footageTypes: z.array(z.enum(FOOTAGE_TYPES)).max(FOOTAGE_TYPES.length).default([]),
});
const MAX_CHARS = 300_000;
const no = (status: number, error: string, detail?: string) => Response.json({ error, detail }, { status, headers: NONE });

/** Start a check. Answers at once with its id; the same text for the same source gives back the check there already is. */
export async function POST(req: Request) {
  const stop = refused(req);
  if (stop) return stop;
  const got = Body.safeParse(await req.json().catch(() => null));
  if (!got.success) return no(400, "bad_request", got.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const b = got.data;
  if (new Set(b.segments.map((s) => s.id)).size !== b.segments.length) return no(400, "bad_request", "segments: every id must be different");
  if (b.segments.reduce((n, s) => n + s.text.length, 0) > MAX_CHARS) return no(413, "too_long", `At most ${MAX_CHARS} letters in one check.`);
  const { script, segments } = toScript(b.segments);
  if (!script) return no(400, "bad_request", "segments: there is no text to check");
  if (new Set(b.documents.map((d) => d.id)).size !== b.documents.length) return no(400, "bad_request", "documents: every id must be different");
  if (b.documents.reduce((n, d) => n + (d.text ?? d.data ?? "").length, 0) > MAX_DOC_CHARS) return no(413, "too_long", "The documents are too large for one check.");
  /* a monetization check reads no facts, so it reads no documents either */
  const docs = b.mode === "monetization_only" ? [] : b.documents, refs = docRefs(docs);
  const hash = textHash(b.segments);
  const earlier = await prisma.review.findMany({ where: { sourceKey: b.sourceKey }, orderBy: { createdAt: "desc" }, take: 20 });
  const footage = [...new Set(b.footageTypes)].sort(), videoTitle = b.videoTitle || b.title;
  const asked = (r: (typeof earlier)[number]) => { const m = r.sourceMeta as unknown as SourceMeta | null; return m?.hash === hash && m.mode === b.mode && sameDocs(m.docs, refs) && r.caseState === b.state && r.caseStatus === b.caseStatus && r.hasMinors === b.hasMinors
    && (r.thumbnailDesc ?? "") === b.thumbnailDesc && [...(Array.isArray(r.footageTypes) ? (r.footageTypes as string[]) : [])].sort().join() === footage.join()
    && (r.videoTitle ?? r.scriptTitle) === videoTitle; };
  const same = earlier.find((r) => asked(r) && summary(r).status !== "failed" && !unchecked(r).length
    /* a check that could not read one of its documents is not the answer for them */
    && (r.status !== "completed" || storedDocs(r).length >= refs.length));
  /* a running one is never started twice, not even with again */
  if (same && (!b.again || alive.has(same.id))) return Response.json({ ...summary(same), reused: true }, { headers: NONE });
  if (alive.size >= MAX_ALIVE) return no(429, "busy", "Three checks are running. Try again in a few minutes.");
  const metadata = { state: b.state, caseStatus: b.caseStatus, hasMinors: b.hasMinors, footageTypes: footage, videoTitle, thumbnailDesc: b.thumbnailDesc || undefined, analysisMode: b.mode };
  /* the newest check of this source failed with these very inputs: go on from its finished steps, as the results page's Retry does */
  const last = earlier[0];
  if (!same && last && asked(last) && summary(last).status === "failed") {
    const review = await prisma.review.update({ where: { id: last.id }, data: { status: "processing", error: null } });
    begin(review.id, review.scriptText, metadata, docs.length ? { docs, refs, known: earlier.flatMap(storedDocs) } : undefined);
    return Response.json({ ...summary(review), reused: false, resumed: true }, { status: 202, headers: NONE });
  }
  const meta: SourceMeta = { hash, kind: b.kind, by: b.by ?? null, mode: b.mode, segments, ...(refs.length ? { docs: refs } : {}) };
  const review = await prisma.review.create({ data: {
    scriptTitle: b.title, videoTitle, thumbnailDesc: b.thumbnailDesc || null, scriptText: script, caseState: b.state, caseStatus: b.caseStatus, hasMinors: b.hasMinors, footageTypes: footage,
    status: "processing", sourceKey: b.sourceKey, sourceMeta: meta as never } });
  begin(review.id, script, metadata,
    docs.length ? { docs, refs, known: earlier.flatMap(storedDocs) } : undefined);
  return Response.json({ ...summary(review), reused: false }, { status: 202, headers: NONE });
}

/** The checks of one script or cut, newest first: ?sourceKey=sorter:script:123 (repeat for several). */
export async function GET(req: Request) {
  const stop = refused(req);
  if (stop) return stop;
  const keys = new URL(req.url).searchParams.getAll("sourceKey").slice(0, 20).filter(ours);
  if (!keys.length) return no(400, "bad_request", "sourceKey is missing");
  const rows = await prisma.review.findMany({ where: { sourceKey: { in: keys } }, orderBy: { createdAt: "desc" }, take: 50 });
  return Response.json({ runs: rows.map(summary) }, { headers: NONE });
}
