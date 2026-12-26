import { z } from "zod";
import { detail, dismissals, NONE } from "@/lib/runs";
import { By, change, dismiss, findFlag, no, open, REASONS, restore } from "@/lib/run-decisions";

export const dynamic = "force-dynamic";

const Body = z.union([
  z.object({ key: z.string().min(1).max(200), by: By, restore: z.literal(true) }),
  z.object({ key: z.string().min(1).max(200), by: By, reason: z.enum(REASONS), note: z.string().trim().max(500).optional(), restore: z.literal(false).optional(),
    replaces: z.number().optional() }), // the "at" of the decision this one takes the place of
]);

/** Dismiss a legal or YouTube finding with a reason, or restore it. Answers with the check as it then is.
 *  With "replaces" the new reason takes the place of that one decision in one step, or 409 and nothing changes. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const got = await open(req, params, Body);
  if ("stop" in got) return got.stop;
  const b = got.body;
  if (!findFlag(got.row, b.key)) return no(404, "not_found", "That finding is not in this check.");
  let changed = false;
  const row = await change(got.row.id, (r) => {
    let dismissed;
    if (b.restore) dismissed = restore(r, b.key);
    else if (b.replaces === undefined) dismissed = dismiss(r, b.key, b.by, b.reason, b.note);
    else if (dismissals(r).find((d) => d.key === b.key)?.at !== b.replaces) { changed = true; return null; }
    else dismissed = dismiss({ ...r, dismissedFlags: restore(r, b.key) as never }, b.key, b.by, b.reason, b.note);
    return dismissed ? { dismissed } : null;
  });
  if (changed) return no(409, "changed", "Someone else changed this decision. Look at it again.");
  return Response.json(detail(row), { headers: NONE });
}
