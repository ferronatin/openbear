import { describe, expect, it } from 'vitest';
import { AnthropicLLM } from './anthropic.js';
import { createLLM } from './index.js';
import { OpenAICompatibleLLM } from './openai.js';
import type { ChatMessage, ToolSpec } from './types.js';

const tools: ToolSpec[] = [{ name: 'remember', description: 'd', parameters: { type: 'object', properties: { fact: { type: 'string' } } } }];
const convo: ChatMessage[] = [
  { role: 'system', content: 'sys' },
  { role: 'user', content: 'oi' },
  { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'remember', arguments: { fact: 'x' } }] },
  { role: 'tool', content: 'Saved.', toolCallId: 'c1', name: 'remember' }
];

function fakeFetch(response: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(response), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('OpenAICompatibleLLM', () => {
  it('maps messages and tool calls both ways', async () => {
    const { fn, calls } = fakeFetch({
      choices: [{ message: { content: null, tool_calls: [{ id: 'c2', function: { name: 'remember', arguments: '{"fact":"y"}' } }] } }]
    });
    const llm = new OpenAICompatibleLLM({ model: 'm', apiKey: 'k', baseURL: 'http://x/v1/', fetch: fn });
    const res = await llm.complete({ messages: convo, tools });
    expect(calls[0].url).toBe('http://x/v1/chat/completions');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.messages[2].tool_calls[0].function).toEqual({ name: 'remember', arguments: '{"fact":"x"}' });
    expect(body.messages[3]).toEqual({ role: 'tool', content: 'Saved.', tool_call_id: 'c1' });
    expect(body.tools[0].function.name).toBe('remember');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer k');
    expect(res).toEqual({ text: '', toolCalls: [{ id: 'c2', name: 'remember', arguments: { fact: 'y' } }] });
  });

  it('throws a readable error on HTTP failure', async () => {
    const { fn } = fakeFetch({ error: 'nope' }, 401);
    const llm = new OpenAICompatibleLLM({ model: 'm', fetch: fn });
    await expect(llm.complete({ messages: convo })).rejects.toThrow('Model request failed (401)');
  });
});

describe('AnthropicLLM', () => {
  it('moves system out, merges tool results into user turns and parses tool_use', async () => {
    const { fn, calls } = fakeFetch({
      content: [
        { type: 'text', text: 'Ok ' },
        { type: 'tool_use', id: 't1', name: 'remember', input: { fact: 'z' } }
      ]
    });
    const llm = new AnthropicLLM({ model: 'claude-haiku-5-5', apiKey: 'k', fetch: fn });
    const res = await llm.complete({ messages: convo, tools });
    const body = JSON.parse(String(calls[0].init.body));
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(body.system).toBe('sys');
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(body.messages[1].content[0]).toEqual({ type: 'tool_use', id: 'c1', name: 'remember', input: { fact: 'x' } });
    expect(body.messages[2].content[0]).toEqual({ type: 'tool_result', tool_use_id: 'c1', content: 'Saved.' });
    expect(body.tools[0].input_schema.type).toBe('object');
    expect((calls[0].init.headers as Record<string, string>)['x-api-key']).toBe('k');
    expect(res).toEqual({ text: 'Ok', toolCalls: [{ id: 't1', name: 'remember', arguments: { fact: 'z' } }] });
  });
});

describe('createLLM', () => {
  it('picks the provider and reads keys from env', () => {
    expect(createLLM({ provider: 'anthropic', model: 'a' }, { ANTHROPIC_API_KEY: 'x' }).id).toBe('anthropic:a');
    expect(createLLM({ provider: 'openai', model: 'b' }, {}).id).toBe('openai:b');
  });
});
