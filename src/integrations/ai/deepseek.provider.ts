import { env } from "../../config/env.js";
import type { AICompletion, AIMessage, AIProvider } from "./ai-provider.interface.js";

const REQUEST_TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 500;

export class DeepSeekProvider implements AIProvider {
  async complete(messages: AIMessage[]): Promise<AICompletion> {
    if (!env.DEEPSEEK_API_KEY) throw new Error("DeepSeek is not configured. Set DEEPSEEK_API_KEY on the server.");
    const endpoint = `${env.DEEPSEEK_BASE_URL.replace(/\/+$/, "")}/chat/completions`;
    const model = env.DEEPSEEK_CHAT_MODEL === "deepseek-flash" ? "deepseek-v4-flash" : env.DEEPSEEK_CHAT_MODEL;

    for (let attempt = 0; attempt < 2; attempt++) {
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            messages,
            response_format: { type: "json_object" },
            max_tokens: 1400,
            temperature: 0.2,
            stream: false,
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        if (attempt === 0 && error instanceof Error && error.name !== "TimeoutError" && error.name !== "AbortError") {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          continue;
        }
        if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
          throw new Error("DeepSeek did not respond before the 30-second timeout");
        }
        throw new Error("DeepSeek could not be reached");
      }

      if (!response.ok) {
        if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          continue;
        }
        if (response.status === 401 || response.status === 403) throw new Error("DeepSeek rejected the server API key or account permissions");
        if (response.status === 429) throw new Error("DeepSeek is rate limiting requests. Please try again shortly.");
        throw new Error(`DeepSeek request failed (HTTP ${response.status})`);
      }

      let result: {
        choices?: Array<{ message?: { content?: unknown } }>;
        usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
      };
      try {
        result = await response.json() as typeof result;
      } catch {
        throw new Error("DeepSeek returned an unreadable response");
      }
      const content = result.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) throw new Error("DeepSeek returned an empty response");
      return {
        content,
        inputTokens: typeof result.usage?.prompt_tokens === "number" ? result.usage.prompt_tokens : undefined,
        outputTokens: typeof result.usage?.completion_tokens === "number" ? result.usage.completion_tokens : undefined,
      };
    }

    throw new Error("DeepSeek request failed after one retry");
  }
}
