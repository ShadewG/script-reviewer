import { NextRequest, NextResponse } from "next/server";
import { suggestFromScript } from "@/lib/suggest";

/** POST {script}: the suggested state and case status, each with the line it rests on. Signed-in only (middleware). */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const script = typeof body?.script === "string" ? body.script.trim() : "";
  if (!script || script.length > 200_000) {
    return NextResponse.json({ error: "Send a script of at most 200,000 characters." }, { status: 400 });
  }
  const data = await suggestFromScript(script);
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
