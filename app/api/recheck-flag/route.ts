import { NextRequest } from "next/server";
import { callClaude } from "@/lib/ai/anthropic";
import type { LegalFlag, PolicyFlag } from "@/lib/pipeline/types";

export const dynamic = "force-dynamic";

function safeJsonParse<T>(text: string): T {
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```[\w]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  if (!cleaned.startsWith("{")) {
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) cleaned = jsonMatch[0];
  }
  return JSON.parse(cleaned) as T;
}

export async function POST(req: NextRequest) {
  const { flag, flagType, additionalContext, scriptLine, state, caseStatus } =
    await req.json();

  if (!flag || !flagType || !additionalContext) {
    return Response.json(
      { error: "flag, flagType, and additionalContext are required" },
      { status: 400 },
    );
  }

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

  try {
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

    return Response.json(parsed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Recheck failed";
    return Response.json({ error: msg }, { status: 500 });
  }
}
