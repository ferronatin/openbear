import { mkdtemp, readFile, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DataStore } from './data.js';
import { cleanSettings, panelServer } from './http.js';
import { qrSvg } from './qr.js';
import { PanelRuntime } from './runtime.js';

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

async function boot() {
  const dir = await mkdtemp(join(tmpdir(), 'openbear-panel-'));
  const data = new DataStore(dir);
  await data.init();
  const runtime = new PanelRuntime(data, quiet);
  const server = panelServer({ data, runtime, logger: quiet, version: '9.9.9' });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
  };
  servers.push(server);
  return { call, data, runtime, dir, logout: () => (cookie = '') };
}
const servers: { close(): void }[] = [];
afterAll(() => servers.forEach(s => s.close()));

describe('panel server', () => {
  it('first run: creates the password, then everything needs the session', async () => {
    const { call, logout, dir } = await boot();
    expect((await call('GET', '/healthz')).body).toEqual({ ok: true, app: 'openbear', version: '9.9.9' });
    const page = await call('GET', '/');
    expect(page.body).toContain('Bem-vindo ao OpenBear');
    expect((await call('GET', '/api/state')).body).toMatchObject({ hasPassword: false, authed: false });
    expect((await call('GET', '/api/status')).status).toBe(401);
    expect((await call('POST', '/api/password/first', { password: 'curta' })).status).toBe(400);
    expect((await call('POST', '/api/password/first', { password: 'segredo123', lang: 'pt' })).status).toBe(200);
    expect((await call('GET', '/api/state')).body).toMatchObject({ hasPassword: true, authed: true });
    // Only once: nobody can reset it from outside.
    expect((await call('POST', '/api/password/first', { password: 'outrasenha1' })).status).toBe(409);
    logout();
    expect((await call('GET', '/api/settings')).status).toBe(401);
    expect((await call('POST', '/api/login', { password: 'errada000' })).status).toBe(401);
    expect((await call('POST', '/api/login', { password: 'segredo123' })).status).toBe(200);
    expect((await call('GET', '/api/settings')).status).toBe(200);
    // Cross-site posts are refused.
    expect((await call('POST', '/api/setup/done', {}, { origin: 'https://evil.example' })).status).toBe(403);
    const admin = await stat(join(dir, 'admin.json'));
    expect(admin.mode & 0o777).toBe(0o600);
  });

  it('locks the login after many wrong passwords', async () => {
    const { call, logout } = await boot();
    await call('POST', '/api/password/first', { password: 'segredo123' });
    logout();
    for (let i = 0; i < 5; i++) await call('POST', '/api/login', { password: `nope${i}xxxx` });
    expect((await call('POST', '/api/login', { password: 'segredo123' })).status).toBe(429);
  });

  it('saves the business and fills persona, rules and a knowledge template; keys never come back', async () => {
    const { call, dir } = await boot();
    await call('POST', '/api/password/first', { password: 'segredo123', lang: 'pt' });
    expect((await call('PUT', '/api/settings', { business: 'Barbearia do Léo', name: 'Bia', kind: 'beauty', owners: '55 11 99999-0000', provider: 'anthropic', model: 'claude-haiku-5-5' })).status).toBe(200);
    const s = (await call('GET', '/api/settings')).body;
    expect(s.persona).toContain('Você é Bia, atendente virtual de Barbearia do Léo');
    expect(s.rules[0]).toContain('Nunca invente');
    expect(s.handoffKeywords).toContain('atendente');
    expect(s.knowledge).toContain('Corte + barba');
    expect(s.owners).toEqual(['5511999990000']);
    let st = (await call('GET', '/api/status')).body;
    expect(st.ai).toMatchObject({ provider: 'anthropic', ready: false, error: 'no_key', hasKey: false });
    await call('PUT', '/api/secrets', { apiKey: 'sk-ant-test-123', groqKey: 'gsk_1' });
    st = (await call('GET', '/api/status')).body;
    expect(st.ai).toMatchObject({ ready: true, hasKey: true });
    expect(st.audio).toMatchObject({ transcribes: true, hasGroq: true });
    expect(JSON.stringify(st)).not.toContain('sk-ant-test-123');
    expect(JSON.stringify((await call('GET', '/api/settings')).body)).not.toContain('sk-ant-test-123');
    expect(await readFile(join(dir, 'secrets.json'), 'utf8')).toContain('sk-ant-test-123');
    expect((await stat(join(dir, 'secrets.json'))).mode & 0o777).toBe(0o600);
    // Junk is ignored.
    await call('PUT', '/api/settings', { provider: 'hacker', baseURL: 'file:///etc/passwd', timezone: 'Not/AZone' });
    const after = (await call('GET', '/api/settings')).body;
    expect(after.provider).toBe('anthropic');
    expect(after.timezone).not.toBe('Not/AZone');
  });

  it('shows the WhatsApp QR as an SVG while pairing', async () => {
    const { call, runtime } = await boot();
    await call('POST', '/api/password/first', { password: 'segredo123' });
    runtime.wa = { state: 'qr', qr: '2@abcdefghijklmnopqrstuvwxyz,0123456789', at: Date.now() };
    const st = (await call('GET', '/api/status')).body;
    expect(st.whatsapp.state).toBe('qr');
    expect(st.whatsapp.qr).toMatch(/^<svg [^>]*viewBox="0 0 \d+ \d+"/);
    expect(qrSvg('hello')).toContain('<path d="M');
  });

  it('cleans settings from the panel', () => {
    expect(cleanSettings({ lang: 'xx', kind: 'food', rules: 'a\n\n b \n', handoffKeywords: ['x', 5], botOn: false, images: 'yes' })).toEqual({ kind: 'food', rules: ['a', 'b'], handoffKeywords: ['x'], botOn: false });
  });
});
