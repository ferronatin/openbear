export type Role = 'system' | 'user' | 'assistant' | 'tool';

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatMessage {
  role: Role;
  content: string;
  /** Present on assistant messages that requested tools. */
  toolCalls?: ToolCall[];
  /** Present on tool messages: the call this result answers. */
  toolCallId?: string;
  /** Present on tool messages: the tool's name. */
  name?: string;
  /** When the message was stored in the history (ms). Not sent to the model. */
  at?: number;
  /** Assistant messages in the history: written by the bot or by a person on the team. */
  by?: 'bot' | 'human';
  /** User messages only: pictures sent with this turn (base64, no data: prefix). */
  images?: { mimetype: string; data: string }[];
}

/** JSON Schema describing a tool's arguments. */
export type JsonSchema = {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
};

export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  tools?: ToolSpec[];
  temperature?: number;
  maxTokens?: number;
}

export interface CompletionResult {
  text: string;
  toolCalls: ToolCall[];
}

/** Anything that can turn a conversation into the next assistant turn. */
export interface LLM {
  readonly id: string;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

export class LLMError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: string
  ) {
    super(message);
    this.name = 'LLMError';
  }
}

export function safeParseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw !== 'string' || raw.trim() === '') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
