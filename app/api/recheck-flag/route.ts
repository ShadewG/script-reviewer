import { NextRequest } from "next/server";
import { recheckFlag } from "@/lib/recheck";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const { flag, flagType, additionalContext, scriptLine, state, caseStatus } =
    await req.json();

  if (!flag || !flagType || !additionalContext) {
    return Response.json(
      { error: "flag, flagType, and additionalContext are required" },
      { status: 400 },
    );
  }

  try {
    return Response.json(await recheckFlag({ flag, flagType, additionalContext, scriptLine, state, caseStatus }));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Recheck failed";
    return Response.json({ error: msg }, { status: 500 });
  }
}
