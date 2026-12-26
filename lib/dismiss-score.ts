import type { LegalFlag, PolicyFlag } from "@/lib/pipeline/types";

/** The score after dismissals (the results page's own sum, shared with FOIA Sorter's route since R-3034). */

/* Severity weights for score adjustment */
const SEVERITY_WEIGHT: Record<string, number> = {
  severe: 12,
  high: 8,
  medium: 4,
  low: 2,
};

/* Impact multiplier for policy flags */
const IMPACT_MULTIPLIER: Record<string, number> = {
  removal_risk: 1.5,
  age_restricted: 1.3,
  no_ads: 1.2,
  limited_ads: 1.0,
  full_ads: 0.5,
};

export function computeAdjustedScore(
  originalScore: number,
  legalFlags: LegalFlag[],
  policyFlags: PolicyFlag[],
  dismissedKeys: Set<string>,
  flagKeyFn: (type: string, line: number | undefined | null, text: string) => string,
): { riskScore: number; verdict: string } {
  /* Calculate total weight of ALL flags */
  let totalWeight = 0;
  let dismissedWeight = 0;

  for (const f of legalFlags) {
    const w = SEVERITY_WEIGHT[f.severity] ?? 4;
    const counselBonus = f.counselReview ? 4 : 0;
    const flagW = w + counselBonus;
    totalWeight += flagW;
    if (dismissedKeys.has(flagKeyFn("legal", f.line, f.text))) {
      dismissedWeight += flagW;
    }
  }

  for (const f of policyFlags) {
    const w = SEVERITY_WEIGHT[f.severity] ?? 4;
    const mult = IMPACT_MULTIPLIER[f.impact] ?? 1;
    const flagW = w * mult;
    totalWeight += flagW;
    if (dismissedKeys.has(flagKeyFn("policy", f.line, f.text))) {
      dismissedWeight += flagW;
    }
  }

  if (totalWeight === 0 || dismissedWeight === 0) {
    return { riskScore: originalScore, verdict: deriveVerdict(originalScore) };
  }

  /* Reduce score proportionally to dismissed weight */
  const reductionRatio = dismissedWeight / totalWeight;
  const adjusted = Math.round(originalScore * (1 - reductionRatio));
  const clamped = Math.max(0, Math.min(100, adjusted));

  return { riskScore: clamped, verdict: deriveVerdict(clamped) };
}

function deriveVerdict(score: number): string {
  if (score <= 30) return "publishable";
  if (score <= 60) return "borderline";
  return "not_publishable";
}
