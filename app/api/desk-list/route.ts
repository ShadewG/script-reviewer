import { fromMachine } from "@/lib/auth/machine";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Names of reviews for the top bar's search (R-7881). Only the bar service on this machine, with its own token; it asks
 *  Portal who may open Script Shield before it shows anything. No token set = off. Names only, never a script's text. */
export async function GET(req: Request) {
  const none = { "Cache-Control": "private, no-store" };
  if (!fromMachine(req, process.env.DESK_LIST_TOKEN)) return Response.json({ error: "bad_token" }, { status: 401, headers: none });
  const rows = await prisma.review.findMany({ orderBy: { createdAt: "desc" }, take: 1000, select: { id: true, createdAt: true, scriptTitle: true, caseState: true } });
  return Response.json(rows, { headers: none });
}
