export interface AIMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AICompletion {
  content: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface AIProvider {
  complete(messages: AIMessage[]): Promise<AICompletion>;
}
