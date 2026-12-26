import { NextRequest } from "next/server";
import { analyzeLine } from "@/lib/analyze-line";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const { scriptText, lineNumber, newText, state, caseStatus, hasMinors } =
    await req.json();

  if (!scriptText || !lineNumber || !newText) {
    return Response.json(
      { error: "scriptText, lineNumber, and newText are required" },
      { status: 400 }
    );
  }

  try {
    return Response.json(await analyzeLine({ scriptText, lineNumber, newText, state, caseStatus, hasMinors }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Analysis failed";
    return Response.json({ error: msg }, { status: 500 });
  }
}
