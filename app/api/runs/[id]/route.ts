import { prisma } from "@/lib/db";
import { detail, NONE, ours, refused } from "@/lib/runs";

export const dynamic = "force-dynamic";

/** One check: its progress while it runs, everything it found when it is done. Only checks started through /api/runs. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const stop = refused(req);
  if (stop) return stop;
  const row = await prisma.review.findUnique({ where: { id: (await params).id } });
  if (!row || !ours(row.sourceKey)) return Response.json({ error: "not_found" }, { status: 404, headers: NONE });
  return Response.json(detail(row), { headers: NONE });
}
