import { LLMError, type ChatMessage, type CompletionRequest, type CompletionResult, type LLM } from './types.js';

export interface AnthropicOptions {
  model: string;
  apiKey?: string;
  baseURL?: string;
  maxTokens?: number;
  fetch?: typeof fetch;
}

type Block =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string };

type AMessage = { role: 'user' | 'assistant'; content: Block[] };

/** Converts the provider-neutral history into Anthropic's alternating user/assistant blocks. */
function toAnthropic(messages: ChatMessage[]): { system: string; messages: AMessage[] } {
  const system = messages
    .filter(m => m.role === 'system')
    .map(m => m.content)
    .join('\n\n');
  const out: AMessage[] = [];
  const push = (role: AMessage['role'], block: Block) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(block);
    else out.push({ role, content: [block] });
  };
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      push('user', { type: 'tool_result', tool_use_id: m.toolCallId ?? '', content: m.content });
    } else if (m.role === 'assistant') {
      if (m.content) push('assistant', { type: 'text', text: m.content });
      for (const c of m.toolCalls ?? []) push('assistant', { type: 'tool_use', id: c.id, name: c.name, input: c.arguments });
    } else {
      for (const img of m.images ?? []) push('user', { type: 'image', source: { type: 'base64', media_type: img.mimetype, data: img.data } });
      push('user', { type: 'text', text: m.content || (m.images?.length ? '(image)' : '(empty message)') });
    }
  }
  return { system, messages: out };
}

export class AnthropicLLM implements LLM {
  readonly id: string;
  private readonly baseURL: string;

  constructor(private readonly opts: AnthropicOptions) {
    this.baseURL = (opts.baseURL ?? 'https://api.anthropic.com').replace(/\/+$/, '');
    this.id = `anthropic:${opts.model}`;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const doFetch = this.opts.fetch ?? fetch;
    const { system, messages } = toAnthropic(req.messages);
    const body: Record<string, unknown> = {
      model: this.opts.model,
      max_tokens: req.maxTokens ?? this.opts.maxTokens ?? 1024,
      system,
      messages,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {})
    };
    if (req.tools?.length) {
      body.tools = req.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    }
    const res = await doFetch(`${this.baseURL}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(this.opts.apiKey ? { 'x-api-key': this.opts.apiKey } : {})
      },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    if (!res.ok) throw new LLMError(`Model request failed (${res.status})`, res.status, text.slice(0, 2000));
    let json: { content?: Block[] };
    try {
      json = JSON.parse(text);
    } catch {
      throw new LLMError('Model returned invalid JSON', res.status, text.slice(0, 2000));
    }
    const blocks = json.content ?? [];
    return {
      text: blocks
        .filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
        .map(b => b.text)
        .join('')
        .trim(),
      toolCalls: blocks
        .filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')
        .map(b => ({ id: b.id, name: b.name, arguments: b.input ?? {} }))
    };
  }
}
