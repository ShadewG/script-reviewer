import { prisma } from "@/lib/db";
import { shown } from "@/lib/unchecked";

export const dynamic = "force-dynamic";

export async function GET() {
  const reviews = await prisma.review.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      createdAt: true,
      scriptTitle: true,
      caseState: true,
      caseStatus: true,
      status: true,
      verdict: true,
      riskScore: true,
      synthesis: true,
      legalFlags: true,
      youtubeFlags: true,
      analysisWarnings: true,
    },
  });
  /* the last four are only read to tell a crashed check: the list does not carry them */
  return Response.json(reviews.map(shown).map(({ synthesis: _s, legalFlags: _l, youtubeFlags: _y, analysisWarnings: _w, ...row }) => row));
}
