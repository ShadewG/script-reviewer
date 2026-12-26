import { z } from "zod";
import { detail, NONE } from "@/lib/runs";
import { By, change, dismiss, findFlag, no, open, REASONS, restore } from "@/lib/run-decisions";

export const dynamic = "force-dynamic";

const Body = z.union([
  z.object({ key: z.string().min(1).max(200), by: By, restore: z.literal(true) }),
  z.object({ key: z.string().min(1).max(200), by: By, reason: z.enum(REASONS), note: z.string().trim().max(500).optional(), restore: z.literal(false).optional() }),
]);

/** Dismiss a legal or YouTube finding with a reason, or restore it. Answers with the check as it then is. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const got = await open(req, params, Body);
  if ("stop" in got) return got.stop;
  const b = got.body;
  if (!findFlag(got.row, b.key)) return no(404, "not_found", "That finding is not in this check.");
  const row = await change(got.row.id, (r) => {
    const dismissed = b.restore ? restore(r, b.key) : dismiss(r, b.key, b.by, b.reason, b.note);
    return dismissed ? { dismissed } : null;
  });
  return Response.json(detail(row), { headers: NONE });
}
