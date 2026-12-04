import type { ChatMessage, CompletionRequest, CompletionResult, ToolCall } from '@openbear/core';
import { safeParseArgs } from '@openbear/core';
import type { FetchFn } from './auth.js';
import type { TokenStore } from './token-store.js';

export const BACKEND = 'https://chatgpt.com/backend-api/codex';

export class ChatGPTApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code = ''
  ) {
    super(message);
    this.name = 'ChatGPTApiError';
  }
}

/** The ChatGPT plan's usage limit was hit. `resetsAt` is epoch ms when known. */
export class UsageLimitError extends Error {
  constructor(
    message: string,
    readonly resetsAt: number | null
  ) {
    super(message);
    this.name = 'UsageLimitError';
  }
}

export interface ModelInfo {
  id: string;
  name: string;
  description?: string;
}

// ---------- Request mapping (provider-neutral history -> Responses API) ----------

type InputItem =
  | { type: 'message'; role: 'user'; content: ({ type: 'input_text'; text: string } | { type: 'input_image'; image_url: string })[] }
  | { type: 'message'; role: 'assistant'; content: { type: 'output_text'; text: string }[] }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

/** Responses API needs closed object schemas. */
export function closeSchemas<T>(schema: T): T {
  if (Array.isArray(schema)) return schema.map(closeSchemas) as unknown as T;
  if (schema && typeof schema === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema)) out[k] = closeSchemas(v);
    if (out.type === 'object' || (out.properties && typeof out.properties === 'object')) out.additionalProperties = false;
    return out as T;
  }
  return schema;
}

export function toResponsesInput(messages: ChatMessage[]): { instructions: string; input: InputItem[] } {
  const instructions = messages
    .filter(m => m.role === 'system')
    .map(m => m.content)
    .join('\n\n');
  const input: InputItem[] = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'user')
      input.push({
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_text', text: m.content || (m.images?.length ? '(image)' : '') },
          ...(m.images ?? []).map(img => ({ type: 'input_image' as const, image_url: `data:${img.mimetype};base64,${img.data}` }))
        ]
      });
    else if (m.role === 'assistant') {
      if (m.content) input.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: m.content }] });
      for (const c of m.toolCalls ?? []) input.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.arguments) });
    } else input.push({ type: 'function_call_output', call_id: m.toolCallId ?? '', output: m.content });
  }
  return { instructions, input };
}

export function buildBody(req: CompletionRequest, model: string, reasoningEffort?: string): Record<string, unknown> {
  const { instructions, input } = toResponsesInput(req.messages);
  const tools = (req.tools ?? []).map(t => ({ type: 'function', name: t.name, description: t.description, parameters: closeSchemas(t.parameters), strict: false }));
  return {
    model,
    instructions,
    input,
    tools,
    ...(tools.length ? { tool_choice: 'auto' } : {}),
    ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
    store: false,
    stream: true
  };
}

// ---------- Streaming response ----------

export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event?: string; data: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const parse = (block: string) => {
    let event: string | undefined;
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    return data.length ? { event, data: data.join('\n') } : null;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let i: number;
      while ((i = buf.indexOf('\n\n')) !== -1) {
        const ev = parse(buf.slice(0, i));
        buf = buf.slice(i + 2);
        if (ev) yield ev;
      }
    }
    const last = parse(buf);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}

export function apiError(status: number, text: string, now: number): Error {
  let body: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === 'object') body = v as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  const e = (body.error && typeof body.error === 'object' ? body.error : body) as Record<string, unknown>;
  const type = String(e.type ?? e.code ?? '');
  const message = typeof e.message === 'string' ? e.message : typeof body.detail === 'string' ? body.detail : text.slice(0, 300);
  if (type === 'usage_limit_reached' || type === 'insufficient_quota' || /usage limit/i.test(message) || (status === 429 && /limit/i.test(type))) {
    const resetsAt = typeof e.resets_at === 'number' ? (e.resets_at > 1e12 ? e.resets_at : e.resets_at * 1000) : typeof e.resets_in_seconds === 'number' ? now + e.resets_in_seconds * 1000 : null;
    return new UsageLimitError(message || 'ChatGPT plan usage limit reached.', resetsAt);
  }
  return new ChatGPTApiError(message || `HTTP ${status}`, status, type);
}

export async function readCompletion(stream: ReadableStream<Uint8Array>, now: number): Promise<CompletionResult> {
  let streamed = '';
  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];
  for await (const ev of readSse(stream)) {
    if (ev.data === '[DONE]') break;
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(ev.data);
    } catch {
      continue;
    }
    const type = String(p.type ?? ev.event ?? '');
    if (type === 'response.output_text.delta' && typeof p.delta === 'string') streamed += p.delta;
    else if (type === 'response.output_item.done' && p.item && typeof p.item === 'object') {
      const item = p.item as Record<string, unknown>;
      if (item.type === 'message' && Array.isArray(item.content)) {
        texts.push((item.content as Record<string, unknown>[]).filter(c => c.type === 'output_text' || c.type === 'text').map(c => String(c.text ?? '')).join(''));
      } else if (item.type === 'function_call') {
        toolCalls.push({ id: String(item.call_id), name: String(item.name), arguments: safeParseArgs(item.arguments) });
      }
    } else if (type === 'response.failed' || type === 'error') {
      const err = p.response && typeof p.response === 'object' ? (p.response as Record<string, unknown>).error : (p.error ?? p);
      throw apiError(429, JSON.stringify({ error: err }), now);
    } else if (type === 'response.completed' || type === 'response.done') break;
  }
  return { text: (texts.join('\n') || streamed).trim(), toolCalls };
}

// ---------- Client ----------

export interface ChatGPTClientOptions {
  backendUrl?: string;
  /** Name sent as the `originator` header. */
  originator?: string;
  clientVersion?: string;
  fetch?: FetchFn;
  now?: () => number;
}

const AUDIO_EXT: Record<string, string> = { 'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm', 'audio/flac': 'flac', 'audio/amr': 'amr' };

export class ChatGPTClient {
  private readonly backend: string;
  private readonly originator: string;
  private readonly version: string;
  private readonly doFetch: FetchFn;
  private readonly now: () => number;

  constructor(
    private readonly tokens: TokenStore,
    opts: ChatGPTClientOptions = {}
  ) {
    this.backend = (opts.backendUrl ?? BACKEND).replace(/\/+$/, '');
    this.originator = opts.originator ?? 'openbear';
    this.version = opts.clientVersion ?? '0.1.0';
    this.doFetch = opts.fetch ?? ((...a) => globalThis.fetch(...a));
    this.now = opts.now ?? Date.now;
  }

  private headers(c: { accessToken: string; accountId: string }, extra: Record<string, string>) {
    return { authorization: `Bearer ${c.accessToken}`, 'chatgpt-account-id': c.accountId, 'openai-beta': 'responses=experimental', originator: this.originator, ...extra };
  }

  /** Sends once; on 401 refreshes the session and retries once. */
  private async send(path: string, init: (c: { accessToken: string; accountId: string }) => RequestInit): Promise<Response> {
    const url = /^https?:/.test(path) ? path : `${this.backend}${path}`;
    let creds = await this.tokens.credentials();
    let res = await this.doFetch(url, init(creds));
    if (res.status === 401) {
      await res.body?.cancel().catch(() => undefined);
      creds = await this.tokens.credentials(creds.accessToken);
      res = await this.doFetch(url, init(creds));
    }
    return res;
  }

  /**
   * Speech to text with the same ChatGPT plan (the endpoint the Codex app uses for voice input).
   * Unofficial, like the rest of this backend.
   */
  async transcribe(audio: Buffer, mimetype?: string, language?: string): Promise<string> {
    const type = (mimetype ?? 'audio/ogg').split(';')[0].trim() || 'audio/ogg';
    const ext = AUDIO_EXT[type] ?? 'ogg';
    const url = `${this.backend.replace(/\/codex$/, '')}/transcribe`;
    const res = await this.send(url, c => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type }), `audio.${ext}`);
      if (language) form.append('language', language);
      return { method: 'POST', headers: { authorization: `Bearer ${c.accessToken}`, 'chatgpt-account-id': c.accountId, originator: this.originator, accept: 'application/json' }, body: form };
    });
    if (!res.ok) throw apiError(res.status, await res.text(), this.now());
    const json = (await res.json()) as { text?: unknown };
    if (typeof json.text !== 'string') throw new ChatGPTApiError('The transcription came back without text.', res.status);
    return json.text.trim();
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await this.send(`/models?client_version=${encodeURIComponent(this.version)}`, c => ({ method: 'GET', headers: this.headers(c, { accept: 'application/json' }) }));
    if (!res.ok) throw apiError(res.status, await res.text(), this.now());
    const json = (await res.json()) as { models?: Record<string, unknown>[] };
    return (json.models ?? [])
      .filter(m => m.visibility === undefined || m.visibility === 'list')
      .map((m, i) => ({ m, i }))
      .sort((a, b) => Number(a.m.priority ?? a.i) - Number(b.m.priority ?? b.i))
      .map(({ m }) => {
        const id = String(m.slug ?? m.id ?? '');
        return { id, name: String(m.display_name ?? id), ...(typeof m.description === 'string' && m.description ? { description: m.description } : {}) };
      })
      .filter(m => m.id);
  }

  async complete(req: CompletionRequest, model: string, reasoningEffort?: string): Promise<CompletionResult> {
    const body = buildBody(req, model, reasoningEffort);
    const res = await this.send('/responses', c => ({
      method: 'POST',
      headers: this.headers(c, { 'content-type': 'application/json', accept: 'text/event-stream' }),
      body: JSON.stringify(body)
    }));
    if (!res.ok) throw apiError(res.status, await res.text(), this.now());
    if (!res.body) throw new ChatGPTApiError('Empty response body.', res.status);
    return readCompletion(res.body, this.now());
  }
}
