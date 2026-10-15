import OpenAI from "openai";
import type { AITextResult } from "./shared";
import { withModelRetry } from "./shared";

let _openrouter: OpenAI | null = null;

// Reasoning models (Claude Opus 5.x, GPT-6) spend hidden reasoning tokens out of
// max_tokens. Add headroom so reasoning can't truncate the visible answer.
const REASONING_HEADROOM_TOKENS = 16000;

export function isOpenRouterConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

export function openRouterModel(envName: string, fallback: string): string {
  return process.env[envName] || fallback;
}

export function getOpenRouter(): OpenAI {
  if (!_openrouter) {
    _openrouter = new OpenAI({
      apiKey: process.env.OPENROUTER_API_KEY,
      baseURL:
        process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
      defaultHeaders: {
        "HTTP-Referer":
          process.env.OPENROUTER_APP_REFERER ||
          "https://script-reviewer.insanity.team",
        "X-Title": process.env.OPENROUTER_APP_TITLE || "Script Reviewer",
      },
    });
  }
  return _openrouter;
}

export async function callOpenRouterDetailed(
  model: string,
  systemPrompt: string,
  userPrompt: string,
  opts?: {
    maxTokens?: number;
    temperature?: number;
    jsonObject?: boolean;
  }
): Promise<AITextResult> {
  return callOpenRouterMessagesDetailed(
    model,
    systemPrompt,
    [{ role: "user", content: userPrompt }],
    opts
  );
}

export async function callOpenRouterMessagesDetailed(
  model: string,
  systemPrompt: string,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  opts?: {
    maxTokens?: number;
    temperature?: number;
    jsonObject?: boolean;
  }
): Promise<AITextResult> {
  return withModelRetry(async () => {
    const request: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming =
      {
        model,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        temperature: opts?.temperature ?? 0.2,
        max_tokens: (opts?.maxTokens ?? 16000) + REASONING_HEADROOM_TOKENS,
      };

    if (opts?.jsonObject) {
      request.response_format = { type: "json_object" };
    }

    const res = await getOpenRouter().chat.completions.create(request);
    return {
      text: res.choices[0]?.message?.content ?? "",
      model: res.model || model,
      usage: {
        inputTokens: res.usage?.prompt_tokens,
        outputTokens: res.usage?.completion_tokens,
      },
    };
  });
}

export async function* streamOpenRouterMessages(
  model: string,
  systemPrompt: string,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  opts?: {
    maxTokens?: number;
    temperature?: number;
  }
): AsyncGenerator<string> {
  const stream = await getOpenRouter().chat.completions.create({
    model,
    messages: [{ role: "system", content: systemPrompt }, ...messages],
    temperature: opts?.temperature ?? 0.2,
    max_tokens: (opts?.maxTokens ?? 4096) + REASONING_HEADROOM_TOKENS,
    stream: true,
  });

  for await (const chunk of stream) {
    const text = chunk.choices[0]?.delta?.content;
    if (text) yield text;
  }
}

