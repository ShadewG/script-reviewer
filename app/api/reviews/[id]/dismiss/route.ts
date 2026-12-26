import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { unchecked } from "@/lib/unchecked";
import type { LegalFlag, PolicyFlag } from "@/lib/pipeline/types";
import { computeAdjustedScore } from "@/lib/dismiss-score";
import { flagKey } from "@/lib/flag-key";

export const dynamic = "force-dynamic";

interface DismissedEntry {
  key: string;
  reason: string;
  at: number;
}

/**
 * POST /api/reviews/[id]/dismiss
 * Body: { dismissed: DismissedEntry[] }
 * Returns: { riskScore, verdict, originalRiskScore, originalVerdict, dismissedFlags }
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await req.json();
  const dismissed: DismissedEntry[] = body.dismissed;

  if (!Array.isArray(dismissed)) {
    return Response.json({ error: "dismissed must be an array" }, { status: 400 });
  }

  const review = await prisma.review.findUnique({ where: { id } });
  if (!review) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  /* Preserve original score on first dismissal */
  const originalRiskScore = review.originalRiskScore ?? review.riskScore ?? 0;
  const originalVerdict = review.originalVerdict ?? review.verdict ?? "borderline";

  /* Get flags from the review data */
  const synthesis = review.synthesis as Record<string, unknown> | null;
  const legalFlags = ((synthesis?.legalFlags ?? review.legalFlags) as LegalFlag[]) || [];
  const policyFlags = ((synthesis?.policyFlags ?? review.youtubeFlags) as PolicyFlag[]) || [];

  /* Build dismissed key set */
  const dismissedKeys = new Set(dismissed.map((d) => d.key));

  /* Compute adjusted score */
  const { riskScore, verdict } = dismissed.length > 0
    ? computeAdjustedScore(originalRiskScore, legalFlags, policyFlags, dismissedKeys, flagKey)
    : { riskScore: originalRiskScore, verdict: originalVerdict };

  /* Persist */
  const updated = await prisma.review.update({
    where: { id },
    data: {
      dismissedFlags: dismissed as never,
      originalRiskScore,
      originalVerdict,
      riskScore,
      verdict,
    },
    select: {
      id: true,
      riskScore: true,
      verdict: true,
      originalRiskScore: true,
      originalVerdict: true,
      dismissedFlags: true,
    },
  });

  return Response.json(unchecked(review).length ? { ...updated, riskScore: null, verdict: null, originalRiskScore: null, originalVerdict: null } : updated);
}
