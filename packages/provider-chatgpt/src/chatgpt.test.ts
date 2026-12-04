import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChatGPTAuthError, toTokens } from './auth.js';
import { buildBody, closeSchemas, toResponsesInput } from './client.js';
import { ChatGPTProvider, MemoryVault, NotLoggedInError, UsageLimitError } from './index.js';
import { FileVault } from './vault.js';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: 'none' })}.${b64(claims)}.sig`;
const accessToken = (n: number, expSec: number) => jwt({ exp: expSec, n, 'https://api.openai.com/auth': { chatgpt_account_id: 'acc_1', chatgpt_plan_type: 'plus' } });
const idToken = jwt({ email: 'lipe@example.com', 'https://api.openai.com/auth': { chatgpt_account_id: 'acc_1', chatgpt_plan_type: 'plus' } });

function sse(events: Record<string, unknown>[]) {
  return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/** A fake auth.openai.com + chatgpt.com backend. */
function fakeOpenAI(opts: { pendingPolls?: number; failFirstResponses401?: boolean; usageLimit?: boolean } = {}) {
  let clock = 1_800_000_000_000;
  let polls = 0;
  let tokenN = 0;
  let refreshes = 0;
  let unauthorizedOnce = !!opts.failFirstResponses401;
  const requests: { url: string; body: unknown; headers: Record<string, string> }[] = [];
  const issue = () => ({ access_token: accessToken(++tokenN, Math.floor(clock / 1000) + 3600), refresh_token: `r${tokenN}`, id_token: idToken });

  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    const raw = String(init.body ?? '');
    const body = raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
    requests.push({ url, body, headers: (init.headers ?? {}) as Record<string, string> });
    if (url.endsWith('/api/accounts/deviceauth/usercode')) return Response.json({ device_auth_id: 'dev_1', user_code: 'ABCD-EFGH', interval: 1 });
    if (url.endsWith('/api/accounts/deviceauth/token')) {
      if (polls++ < (opts.pendingPolls ?? 1)) return new Response('{}', { status: 403 });
      return Response.json({ authorization_code: 'auth_code', code_challenge: 'c', code_verifier: 'verifier' });
    }
    if (url.endsWith('/oauth/token')) {
      if (body.grant_type === 'refresh_token') refreshes++;
      return Response.json(issue());
    }
    if (url === 'https://chatgpt.com/backend-api/transcribe') {
      const form = init.body as FormData;
      const file = form.get('file') as File;
      return Response.json({ text: ` ${file.name}:${file.type}:${form.get('language')}:${(await file.arrayBuffer()).byteLength} ` });
    }
    if (url.includes('/models')) return Response.json({ models: [{ slug: 'model-b', priority: 2 }, { slug: 'model-a', display_name: 'Model A', priority: 1 }, { slug: 'hidden', visibility: 'hide' }] });
    if (url.endsWith('/responses')) {
      if (unauthorizedOnce) {
        unauthorizedOnce = false;
        return new Response('{}', { status: 401 });
      }
      if (opts.usageLimit) return Response.json({ error: { type: 'usage_limit_reached', message: 'Limit', resets_in_seconds: 60 } }, { status: 429 });
      return sse([
        { type: 'response.output_text.delta', delta: 'Oi' },
        { type: 'response.output_item.done', item: { type: 'reasoning', summary: [] } },
        { type: 'response.output_item.done', item: { type: 'message', content: [{ type: 'output_text', text: 'Oi! Tudo bem?' }] } },
        { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call_1', name: 'remember', arguments: '{"fact":"x"}' } },
        { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 5 } } }
      ]);
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof globalThis.fetch;

  return {
    fetch,
    requests,
    get refreshes() {
      return refreshes;
    },
    advance: (ms: number) => (clock += ms),
    now: () => clock
  };
}

function provider(fake: ReturnType<typeof fakeOpenAI>, extra: Partial<ConstructorParameters<typeof ChatGPTProvider>[0]> = {}) {
  return new ChatGPTProvider({
    vault: new MemoryVault(),
    auth: { fetch: fake.fetch, now: fake.now, sleep: async () => undefined },
    client: { fetch: fake.fetch },
    ...extra
  });
}

describe('ChatGPT device-code login', () => {
  it('logs in, stores tokens and reports the account', async () => {
    const fake = fakeOpenAI({ pendingPolls: 2 });
    const p = provider(fake);
    expect(await p.status()).toEqual({ connected: false });

    const session = await p.startLogin();
    expect(session.userCode).toBe('ABCD-EFGH');
    expect(session.verificationUrl).toBe('https://auth.openai.com/codex/device');
    expect(await session.done).toEqual({ accountId: 'acc_1', email: 'lipe@example.com', plan: 'plus' });

    const exchange = fake.requests.find(r => r.url.endsWith('/oauth/token'))!;
    expect(exchange.body).toMatchObject({ grant_type: 'authorization_code', code: 'auth_code', code_verifier: 'verifier', redirect_uri: 'https://auth.openai.com/deviceauth/callback' });
    expect(fake.requests.filter(r => r.url.endsWith('/deviceauth/token'))).toHaveLength(3);
    expect(await p.status()).toMatchObject({ connected: true, accountId: 'acc_1', email: 'lipe@example.com' });
  });

  it('can be cancelled', async () => {
    const fake = fakeOpenAI({ pendingPolls: 1000 });
    const p = new ChatGPTProvider({
      vault: new MemoryVault(),
      auth: { fetch: fake.fetch, now: fake.now, sleep: () => new Promise(r => setTimeout(r, 5)) },
      client: { fetch: fake.fetch }
    });
    const session = await p.startLogin();
    session.cancel();
    await expect(session.done).rejects.toMatchObject({ kind: 'cancelled' });
  });

  it('fails clearly when not logged in', async () => {
    const p = provider(fakeOpenAI());
    await expect(p.complete({ messages: [{ role: 'user', content: 'oi' }] })).rejects.toBeInstanceOf(NotLoggedInError);
  });
});

describe('ChatGPT completions', () => {
  async function loggedIn(opts: Parameters<typeof fakeOpenAI>[0] = {}, extra = {}) {
    const fake = fakeOpenAI(opts);
    const p = provider(fake, extra);
    await (await p.startLogin()).done;
    return { fake, p };
  }

  it('sends the Responses request and parses text and tool calls from the stream', async () => {
    const { fake, p } = await loggedIn();
    const res = await p.complete({
      messages: [
        { role: 'system', content: 'Be nice' },
        { role: 'user', content: 'oi' }
      ],
      tools: [{ name: 'remember', description: 'd', parameters: { type: 'object', properties: { fact: { type: 'string' } } } }]
    });
    expect(res).toEqual({ text: 'Oi! Tudo bem?', toolCalls: [{ id: 'call_1', name: 'remember', arguments: { fact: 'x' } }] });

    const call = fake.requests.find(r => r.url.endsWith('/responses'))!;
    expect(call.url).toBe('https://chatgpt.com/backend-api/codex/responses');
    expect(call.headers['chatgpt-account-id']).toBe('acc_1');
    expect(call.headers.originator).toBe('openbear');
    expect(call.body).toMatchObject({ model: 'model-a', instructions: 'Be nice', store: false, stream: true, tool_choice: 'auto' });
  });

  it('uses the configured model instead of the account default', async () => {
    const { fake, p } = await loggedIn({}, { model: 'model-b' });
    await p.complete({ messages: [{ role: 'user', content: 'oi' }] });
    expect(fake.requests.find(r => r.url.endsWith('/responses'))!.body).toMatchObject({ model: 'model-b' });
  });

  it('transcribes voice notes with the same ChatGPT sign-in', async () => {
    const { fake, p } = await loggedIn();
    const text = await p.transcriber('pt').transcribe(Buffer.from('OggS1234'), 'audio/ogg; codecs=opus');
    expect(text).toBe('audio.ogg:audio/ogg:pt:8');
    const req = fake.requests.find(r => r.url.endsWith('/transcribe'))!;
    expect(req.headers).toMatchObject({ 'chatgpt-account-id': 'acc_1', originator: 'openbear' });
    expect(req.headers.authorization).toMatch(/^Bearer /);
  });

  it('lists visible models sorted by priority', async () => {
    const { p } = await loggedIn();
    expect((await p.listModels()).map(m => m.id)).toEqual(['model-a', 'model-b']);
  });

  it('refreshes once on 401 and retries', async () => {
    const { fake, p } = await loggedIn({ failFirstResponses401: true }, { model: 'm' });
    const res = await p.complete({ messages: [{ role: 'user', content: 'oi' }] });
    expect(res.text).toBe('Oi! Tudo bem?');
    expect(fake.refreshes).toBe(1);
  });

  it('refreshes before expiry and shares one refresh between concurrent calls', async () => {
    const { fake, p } = await loggedIn({}, { model: 'm' });
    fake.advance(58 * 60_000); // token expires in 2 minutes
    await Promise.all([1, 2, 3].map(() => p.complete({ messages: [{ role: 'user', content: 'oi' }] })));
    expect(fake.refreshes).toBe(1);
  });

  it('turns plan limits into UsageLimitError', async () => {
    const { p } = await loggedIn({ usageLimit: true }, { model: 'm' });
    await expect(p.complete({ messages: [{ role: 'user', content: 'oi' }] })).rejects.toBeInstanceOf(UsageLimitError);
  });

  it('forgets the account on logout', async () => {
    const { p } = await loggedIn();
    await p.logout();
    expect(await p.status()).toEqual({ connected: false });
  });
});

describe('mapping helpers', () => {
  it('maps history to Responses input items', () => {
    const { instructions, input } = toResponsesInput([
      { role: 'system', content: 'S' },
      { role: 'user', content: 'u' },
      { role: 'assistant', content: 'a', toolCalls: [{ id: 'c', name: 't', arguments: { x: 1 } }] },
      { role: 'tool', content: 'r', toolCallId: 'c' }
    ]);
    expect(instructions).toBe('S');
    expect(input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'u' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'a' }] },
      { type: 'function_call', call_id: 'c', name: 't', arguments: '{"x":1}' },
      { type: 'function_call_output', call_id: 'c', output: 'r' }
    ]);
  });

  it('closes object schemas, nested too', () => {
    const s = closeSchemas({ type: 'object', properties: { a: { type: 'array', items: { type: 'object', properties: {} } } } });
    expect(s).toMatchObject({ additionalProperties: false, properties: { a: { items: { additionalProperties: false } } } });
    expect(buildBody({ messages: [] }, 'm')).not.toHaveProperty('tool_choice');
  });

  it('rejects token responses without an account id', () => {
    expect(() => toTokens({ access_token: jwt({}), refresh_token: 'r' }, 0)).toThrow(ChatGPTAuthError);
  });
});

describe('FileVault', () => {
  it('encrypts tokens on disk with a private key file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openbear-vault-'));
    const vault = new FileVault(dir, undefined);
    await vault.set('chatgpt', { refreshToken: 'super-secret' });
    const onDisk = await readFile(join(dir, 'chatgpt.enc'), 'utf8');
    expect(onDisk).not.toContain('super-secret');
    expect(await vault.get('chatgpt')).toEqual({ refreshToken: 'super-secret' });
    expect((await stat(join(dir, 'master.key'))).mode & 0o777).toBe(0o600);
    expect(await new FileVault(dir).get('chatgpt')).toEqual({ refreshToken: 'super-secret' });
    await vault.delete('chatgpt');
    expect(await vault.get('chatgpt')).toBeNull();
  });
});
