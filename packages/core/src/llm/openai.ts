import { LLMError, safeParseArgs, type ChatMessage, type CompletionRequest, type CompletionResult, type LLM } from './types.js';

export interface OpenAICompatibleOptions {
  model: string;
  apiKey?: string;
  /** Any OpenAI-compatible endpoint: OpenAI, OpenRouter, Groq, Together, Ollama (`http://localhost:11434/v1`), LM Studio... */
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

type OAIPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type OAIMessage =
  | { role: 'system' | 'user'; content: string | OAIPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; content: string; tool_call_id: string };

function toOpenAI(messages: ChatMessage[]): OAIMessage[] {
  return messages.map(m => {
    if (m.role === 'tool') return { role: 'tool', content: m.content, tool_call_id: m.toolCallId ?? '' };
    if (m.role === 'assistant') {
      return {
        role: 'assistant',
        content: m.content || null,
        ...(m.toolCalls?.length
          ? { tool_calls: m.toolCalls.map(c => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) }
          : {})
      };
    }
    if (m.role === 'user' && m.images?.length) {
      return {
        role: 'user',
        content: [
          { type: 'text', text: m.content || '(image)' },
          ...m.images.map(img => ({ type: 'image_url' as const, image_url: { url: `data:${img.mimetype};base64,${img.data}` } }))
        ]
      };
    }
    return { role: m.role, content: m.content };
  });
}

export class OpenAICompatibleLLM implements LLM {
  readonly id: string;
  private readonly baseURL: string;

  constructor(private readonly opts: OpenAICompatibleOptions) {
    this.baseURL = (opts.baseURL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.id = `openai:${opts.model}`;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const doFetch = this.opts.fetch ?? fetch;
    const body: Record<string, unknown> = {
      model: this.opts.model,
      messages: toOpenAI(req.messages),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.maxTokens !== undefined ? { max_tokens: req.maxTokens } : {})
    };
    if (req.tools?.length) {
      body.tools = req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    }
    const res = await doFetch(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
        ...this.opts.headers
      },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    if (!res.ok) throw new LLMError(`Model request failed (${res.status})`, res.status, text.slice(0, 2000));
    let json: {
      choices?: { message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
    };
    try {
      json = JSON.parse(text);
    } catch {
      throw new LLMError('Model returned invalid JSON', res.status, text.slice(0, 2000));
    }
    const msg = json.choices?.[0]?.message;
    return {
      text: (msg?.content ?? '').trim(),
      toolCalls: (msg?.tool_calls ?? []).map(c => ({ id: c.id, name: c.function.name, arguments: safeParseArgs(c.function.arguments) }))
    };
  }
}
