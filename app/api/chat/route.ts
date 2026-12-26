import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { streamClaudeMessages } from "@/lib/ai/anthropic";
import { reviewChatPrompt } from "@/lib/chat-context";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const { reviewId, messages } = await req.json();

  if (!reviewId || !Array.isArray(messages) || messages.length === 0) {
    return Response.json(
      { error: "reviewId and messages are required" },
      { status: 400 },
    );
  }

  const review = await prisma.review.findUnique({ where: { id: reviewId } });
  if (!review) {
    return Response.json({ error: "Review not found" }, { status: 404 });
  }

  const systemPrompt = reviewChatPrompt(review);

  try {
    const anthropicMessages = messages.map((m: { role: string; content: string }) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        try {
          for await (const text of streamClaudeMessages(
            systemPrompt,
            anthropicMessages,
            { maxTokens: 4096, temperature: 0.2 }
          )) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ text })}\n\n`),
            );
          }
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Stream error";
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: msg })}\n\n`),
          );
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Chat failed";
    return Response.json({ error: msg }, { status: 500 });
  }
}
