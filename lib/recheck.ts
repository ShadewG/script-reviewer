import { callClaude } from "@/lib/ai/anthropic";

/** Re-assess one flag with evidence. One prompt and one model call for the results page and FOIA Sorter (R-3034). */

function safeJsonParse<T>(text: string): T {
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```[\w]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  if (!cleaned.startsWith("{")) {
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleaned = jsonMatch[0];
  }
  return JSON.parse(cleaned) as T;
}

export async function recheckFlag({ flag, flagType, additionalContext, scriptLine, state, caseStatus }: {
  flag: { severity?: string; text?: string; reasoning?: string; riskType?: string; saferRewrite?: string };
  flagType: string; additionalContext: string; scriptLine?: string; state?: string; caseStatus?: string;
}) {
  const prompt = `You are reviewing a flag raised during a true crime documentary script analysis. The user has provided ADDITIONAL EVIDENCE that may change the severity of this flag. Re-evaluate the flag considering the new information.

STATE: ${state || "Unknown"}
CASE STATUS: ${caseStatus || "Unknown"}

ORIGINAL FLAG:
- Type: ${flagType}
- Severity: ${flag.severity}
- Text flagged: "${flag.text}"
- Reasoning: ${flag.reasoning}
${flag.riskType ? `- Risk type: ${flag.riskType}` : ""}
${flag.saferRewrite ? `- Suggested rewrite: ${flag.saferRewrite}` : ""}
${scriptLine ? `\nSCRIPT LINE: "${scriptLine}"` : ""}

USER-PROVIDED ADDITIONAL EVIDENCE/CONTEXT:
${additionalContext}

Based on this additional evidence, re-evaluate the flag. If the evidence supports the claim in the script (e.g., police reports confirm the facts stated), the severity should be LOWERED. If the evidence contradicts or is irrelevant, keep or raise the severity.

Return JSON:
{
  "originalSeverity": "${flag.severity}",
  "newSeverity": "low|medium|high|severe",
  "changed": true/false,
  "reasoning": "Explain why the severity was changed or kept the same, referencing the specific evidence provided",
  "recommendation": "What the user should do (keep as-is, edit the line, add a citation, etc.)"
}`;

  const result = await callClaude(
    "You are a legal and media compliance expert reviewing documentary scripts. Be precise about how evidence affects risk assessment.",
    prompt,
  );
  const parsed = safeJsonParse<{
    originalSeverity: string;
    newSeverity: string;
    changed: boolean;
    reasoning: string;
    recommendation: string;
  }>(result);
  return parsed;
}
