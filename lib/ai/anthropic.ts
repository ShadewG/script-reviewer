import Anthropic from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import type { AITextResult } from "./shared";
import { withModelRetry } from "./shared";
import { callChatGPT, streamChatGPTMessages, useChatGPT } from "./chatgpt";
import {
  callOpenRouterDetailed,
  isOpenRouterConfigured,
  openRouterModel,
  streamOpenRouterMessages,
} from "./openrouter";

let _anthropic: Anthropic | null = null;
function getAnthropic(): Anthropic {
  if (!_anthropic) _anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return _anthropic;
}

export async function callClaude(
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  const res = await callClaudeDetailed(systemPrompt, userPrompt);
  return res.text;
}

export async function callClaudeDetailed(
  systemPrompt: string,
  userPrompt: string
): Promise<AITextResult> {
  if (useChatGPT()) {
    return callChatGPT({ system: systemPrompt, prompt: userPrompt, label: "claude-role", effort: "high" });
  }
  if (isOpenRouterConfigured()) {
    return callOpenRouterDetailed(
      openRouterModel("OPENROUTER_CLAUDE_MODEL", "anthropic/claude-opus-4.6"),
      systemPrompt,
      userPrompt,
      { temperature: 0.2, maxTokens: 16000 }
    );
  }

  return withModelRetry(async () => {
    const stream = getAnthropic().messages.stream({
      model: "claude-opus-4-6",
      max_tokens: 16000,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
      temperature: 0.2,
    });
    const response = await stream.finalMessage();
    const block = response.content[0];
    return {
      text: block.type === "text" ? block.text : "",
      model: "claude-opus-4-6",
      usage: {
        inputTokens: response.usage?.input_tokens,
        outputTokens: response.usage?.output_tokens,
      },
    };
  });
}

export async function* streamClaudeMessages(
  systemPrompt: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  opts?: {
    maxTokens?: number;
    temperature?: number;
    model?: string;
  }
): AsyncGenerator<string> {
  if (useChatGPT()) {
    yield* streamChatGPTMessages(systemPrompt, messages);
    return;
  }
  if (isOpenRouterConfigured()) {
    const openRouterMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] =
      messages.map((message) => ({
        role: message.role,
        content: message.content,
      }));

    yield* streamOpenRouterMessages(
      opts?.model ||
        openRouterModel("OPENROUTER_CLAUDE_CHAT_MODEL", "anthropic/claude-sonnet-4.6"),
      systemPrompt,
      openRouterMessages,
      { maxTokens: opts?.maxTokens ?? 4096, temperature: opts?.temperature ?? 0.2 }
    );
    return;
  }

  const stream = getAnthropic().messages.stream({
    model: opts?.model || "claude-sonnet-4-6",
    max_tokens: opts?.maxTokens ?? 4096,
    system: systemPrompt,
    messages,
    temperature: opts?.temperature ?? 0.2,
  });

  for await (const event of stream) {
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "text_delta"
    ) {
      yield event.delta.text;
    }
  }
}
