import { z } from "zod";
import { analyzeLine } from "@/lib/analyze-line";
import { detail, NONE } from "@/lib/runs";
import { accept, By, change, findFlag, lineOf, no, once, open, tested, testedKey } from "@/lib/run-decisions";

export const dynamic = "force-dynamic";

const Body = z.object({ key: z.string().min(1).max(200), newText: z.string().trim().min(1).max(20_000), accept: z.boolean().optional(), by: By });

/** Test new wording for the line a finding is on, or (accept) save the tested wording with who and when. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const got = await open(req, params, Body);
  if ("stop" in got) return got.stop;
  const { key, newText, by } = got.body, r = got.row, line = findFlag(r, key)?.flag.line, original = lineOf(r, line);
  if (typeof line !== "number" || original === null) return no(404, "not_found", "That finding has no line to edit.");
  const memo = testedKey(r.id, line, newText);
  if (got.body.accept) {
    const verdict = tested.get(memo);
    if (!verdict) return no(409, "not_tested", "Test the line again before accepting it.");
    const row = await change(r.id, (now) => accept(now, line, original, newText, verdict, by));
    return Response.json(detail(row), { headers: NONE });
  }
  try {
    const out = await once(memo, () => analyzeLine({ scriptText: r.scriptText, lineNumber: line, newText, state: r.caseState, caseStatus: r.caseStatus, hasMinors: r.hasMinors }));
    if (out.verdict !== "error") {
      if (tested.size > 500) tested.clear();
      tested.set(memo, out.verdict);
    }
    return Response.json(out, { headers: NONE });
  } catch (err) {
    console.error("[runs] line", r.id, err instanceof Error ? err.message : err);
    return no(502, "failed");
  }
}
