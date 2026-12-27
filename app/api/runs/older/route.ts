import { z } from "zod";
import { prisma } from "@/lib/db";
import { asStored, flat, matchOf, MIN_SAME } from "@/lib/run-older";
import { detail, NONE, refused, riskyLines } from "@/lib/runs";
import { shown } from "@/lib/unchecked";

export const dynamic = "force-dynamic";

const Body = z.object({
  docIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{20,100}$/)).max(5).default([]), // the Google Doc(s) the script came from
  texts: z.array(z.string().max(400_000)).max(30).default([]), // the script as it reads now and as it was saved before
  id: z.string().min(10).max(40).nullish(), // one of the matches: its report
});
const no = (status: number, error: string) => Response.json({ error }, { status, headers: NONE });

/** R-3034: this script's checks made on the standalone page itself (no sourceKey). Read only: a finished one, and only
 *  one that certainly is this script (lib/run-older.ts). */
export async function POST(req: Request) {
  const stop = refused(req);
  if (stop) return stop;
  const got = Body.safeParse(await req.json().catch(() => null));
  if (!got.success) return no(400, "bad_request");
  const { docIds, id } = got.data;
  const texts = [...new Set(got.data.texts.flatMap((t) => [flat(t), asStored(t)]))].filter((t) => t.length >= MIN_SAME);
  if (!docIds.length && !texts.length) return Response.json({ runs: [] }, { headers: NONE });
  const rows = await prisma.review.findMany({ where: { sourceKey: null, status: "completed" }, orderBy: { createdAt: "desc" }, take: 500,
    select: { id: true, sourceUrl: true, scriptText: true } });
  const found = new Map(rows.flatMap((r) => { const how = matchOf(r, docIds, texts); return how ? [[r.id, how] as const] : []; }));
  if (id) {
    const row = found.has(id) ? await prisma.review.findUnique({ where: { id } }) : null;
    return row ? Response.json({ ...detail(row), matched: found.get(id) }, { headers: NONE }) : no(404, "not_found");
  }
  const list = await prisma.review.findMany({ where: { id: { in: [...found.keys()].slice(0, 30) } }, orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, scriptTitle: true, verdict: true, riskScore: true,
      status: true, synthesis: true, legalFlags: true, youtubeFlags: true, analysisWarnings: true, factCheckData: true, dismissedFlags: true } });
  return Response.json({ runs: list.map((row) => ({ ...shown(row), riskyLines: riskyLines(row) })).map((r) => ({ riskyLines: r.riskyLines, id: r.id, startedAt: r.createdAt, title: r.scriptTitle, verdict: r.verdict, riskScore: r.riskScore, notChecked: r.notChecked, matched: found.get(r.id) })) }, { headers: NONE });
}
