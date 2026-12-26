import { z } from "zod";
import { recheckFlag } from "@/lib/recheck";
import { NONE } from "@/lib/runs";
import { By, findFlag, lineOf, no, once, open } from "@/lib/run-decisions";

export const dynamic = "force-dynamic";

const Body = z.object({ key: z.string().min(1).max(200), evidence: z.string().trim().min(1).max(4000), by: By });

/** Re-assess one finding with evidence: the results page's own call. Stores nothing, as there. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const got = await open(req, params, Body);
  if ("stop" in got) return got.stop;
  const { key, evidence } = got.body, r = got.row, found = findFlag(r, key);
  if (!found) return no(404, "not_found", "That finding is not in this check.");
  try {
    const out = await once(JSON.stringify(["recheck", r.id, key, evidence]), () => recheckFlag({
      flag: found.flag, flagType: found.kind, additionalContext: evidence, scriptLine: lineOf(r, found.flag.line) ?? undefined,
      state: r.caseState, caseStatus: r.caseStatus }));
    return Response.json(out, { headers: NONE });
  } catch (err) {
    console.error("[runs] recheck", r.id, err instanceof Error ? err.message : err);
    return no(502, "failed");
  }
}
