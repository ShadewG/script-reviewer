/** R-3034: a check that crashed has no verdict. Older runs stored a made-up "borderline, 50" (or a model's verdict over
 *  a step that never ran), so this is decided when a check is read; the stored row stays as it is. */
type Row = { status?: string | null; synthesis?: unknown; legalFlags?: unknown; youtubeFlags?: unknown; analysisWarnings?: unknown };

export function unchecked(r: Row): string[] {
  if (r.status !== "completed") return [];
  const report = (r.synthesis ?? {}) as { summary?: unknown; analysisWarnings?: unknown };
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const warnings = list(r.analysisWarnings ?? report.analysisWarnings).map(String);
  const legal = list(r.legalFlags) as { text?: string }[];
  const said = (start: string) => warnings.some((w) => w.startsWith(start));
  const parts = [
    ...(legal.some((f) => f.text === "LEGAL REVIEW STAGE FAILED") || said("Legal review stage degraded") ? ["Legal wording"] : []),
    ...(said("YouTube policy stage degraded") ? ["YouTube rules"] : []),
    ...(/^Synthesis stage (error|encountered)/.test(String(report.summary ?? "")) ? ["Summary"] : []),
  ];
  /* nothing found, and a step that should have looked crashed */
  if (!parts.length && !legal.length && !list(r.youtubeFlags).length && (said("Fact-check stage degraded") || said("Case research stage degraded"))) parts.push("Facts");
  return parts;
}

export const notCheckedText = (parts: string[]) => `Not checked: the ${parts.join(" and ")} step${parts.length > 1 ? "s" : ""} did not finish, so there is no verdict.`;

/** The row as it may be shown. No check shows an overall verdict or score: measured against what we published they were
 *  not reliable, so the flagged lines are the answer (R-3034). Stored rows stay as they are.
 *  A check that crashed also shows no rating or summary. */
export function shown<T extends Row>(r: T): T & { notChecked: string[] } {
  const notChecked = unchecked(r);
  const report = r.synthesis as Record<string, unknown> | null | undefined;
  const crashed = notChecked.length ? { riskDashboard: null, summary: notCheckedText(notChecked) } : {};
  return { ...r, notChecked, verdict: null, riskScore: null, originalRiskScore: null, originalVerdict: null,
    ...(report ? { synthesis: { ...report, verdict: null, riskScore: null, ...crashed } } : {}) };
}
