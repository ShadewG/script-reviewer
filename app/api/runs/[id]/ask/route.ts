import { z } from "zod";
import { streamClaudeMessages } from "@/lib/ai/anthropic";
import { reviewChatPrompt } from "@/lib/chat-context";
import { NONE } from "@/lib/runs";
import { no, once, open } from "@/lib/run-decisions";

export const dynamic = "force-dynamic";

const Body = z.object({
  question: z.string().trim().min(1).max(2000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(12000) })).max(20).default([]),
});

/** R-3034: a follow-up question about a finished check, answered as the results page's chat answers it. Stores nothing. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const got = await open(req, params, Body);
  if ("stop" in got) return got.stop;
  const messages = [...got.body.history, { role: "user" as const, content: got.body.question }], r = got.row;
  try {
    const answer = await once(JSON.stringify(["ask", r.id, messages]), async () => {
      let text = "";
      for await (const part of streamClaudeMessages(reviewChatPrompt(r), messages, { maxTokens: 4096, temperature: 0.2 })) text += part;
      return text.trim();
    });
    if (!answer) return no(502, "failed");
    return Response.json({ answer }, { headers: NONE });
  } catch (err) {
    console.error("[runs] ask", r.id, err instanceof Error ? err.message : err);
    return no(502, "failed");
  }
}
