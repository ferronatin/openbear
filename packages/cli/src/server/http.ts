import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Logger } from '@openbear/core';
import { BASE_URLS, type DataStore, type Kind, type Lang, type Provider, type Settings } from './data.js';
import { PANEL_HTML } from './panel.js';
import { qrSvg } from './qr.js';
import type { PanelRuntime } from './runtime.js';
import { persona, starterHandoff, starterKnowledge, starterRules } from './templates.js';

const SESSION_DAYS = 30;
const COOKIE = 'ob_session';

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function readBody(req: IncomingMessage, limit = 1_000_000): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, 'too_large');
    chunks.push(c as Buffer);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
const list = (v: unknown, max = 40, each = 300) =>
  Array.isArray(v)
    ? v
        .map(x => str(x, each))
        .filter((x): x is string => !!x)
        .slice(0, max)
    : typeof v === 'string'
      ? v
          .split('\n')
          .map(x => x.trim())
          .filter(Boolean)
          .slice(0, max)
      : undefined;

const PROVIDERS: Provider[] = ['chatgpt', 'anthropic', 'openai', 'openrouter', 'ollama'];
const KINDS: Kind[] = ['beauty', 'food', 'store', 'health', 'other'];
const LANGS: Lang[] = ['pt', 'en', 'es'];

/** Only the fields the panel may change, cleaned up. */
export function cleanSettings(b: Record<string, unknown>): Partial<Settings> {
  const out: Partial<Settings> = {};
  if (LANGS.includes(b.lang as Lang)) out.lang = b.lang as Lang;
  if (KINDS.includes(b.kind as Kind)) out.kind = b.kind as Kind;
  if (PROVIDERS.includes(b.provider as Provider)) out.provider = b.provider as Provider;
  for (const k of ['business', 'name', 'timezone', 'model', 'baseURL', 'handoffMessage'] as const) {
    const v = str(b[k], k === 'handoffMessage' ? 600 : 200);
    if (v !== undefined) out[k] = v;
  }
  const p = str(b.persona, 4000);
  if (p !== undefined) out.persona = p;
  if (out.baseURL && !/^https?:\/\//i.test(out.baseURL)) delete out.baseURL;
  if (out.timezone) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: out.timezone });
    } catch {
      delete out.timezone;
    }
  }
  const rules = list(b.rules, 30, 500);
  if (rules) out.rules = rules;
  const kw = list(b.handoffKeywords, 30, 80);
  if (kw) out.handoffKeywords = kw;
  const owners = list(b.owners, 10, 30);
  if (owners) out.owners = owners.map(o => o.replace(/\D/g, '')).filter(o => o.length >= 10);
  for (const k of ['images', 'audio', 'botOn'] as const) if (typeof b[k] === 'boolean') out[k] = b[k] as boolean;
  return out;
}

export interface PanelServerOptions {
  data: DataStore;
  runtime: PanelRuntime;
  logger: Logger;
  version: string;
}

/** The OpenBear panel: one page plus a small JSON API, protected by the owner's password. */
export function panelServer({ data, runtime, logger, version }: PanelServerOptions): Server {
  const attempts = new Map<string, { n: number; until: number }>();

  const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');
  const makeToken = async () => {
    const { secret } = await data.admin();
    const exp = String(Date.now() + SESSION_DAYS * 86_400_000);
    return `${exp}.${sign(secret, exp)}`;
  };
  const authed = async (req: IncomingMessage) => {
    const raw = (req.headers.cookie ?? '').split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`));
    if (!raw) return false;
    const [exp, sig] = decodeURIComponent(raw.slice(COOKIE.length + 1)).split('.');
    if (!exp || !sig || Number(exp) < Date.now()) return false;
    const want = Buffer.from(sign((await data.admin()).secret, exp));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  };
  const secure = (req: IncomingMessage) => req.headers['x-forwarded-proto'] === 'https' || (req.socket as { encrypted?: boolean }).encrypted === true;
  const setCookie = (req: IncomingMessage, res: ServerResponse, token: string, maxAge = SESSION_DAYS * 86400) =>
    res.setHeader('set-cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure(req) ? '; Secure' : ''}`);
  const ip = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || '?';
  const throttle = (req: IncomingMessage) => {
    const a = attempts.get(ip(req));
    if (a && a.until > Date.now()) throw new HttpError(429, 'too_many_attempts');
  };
  const failed = (req: IncomingMessage) => {
    const key = ip(req);
    const a = attempts.get(key) ?? { n: 0, until: 0 };
    a.n++;
    if (a.n >= 5) {
      a.until = Date.now() + 60_000 * Math.min(15, a.n - 4);
    }
    attempts.set(key, a);
  };

  async function status() {
    const s = await data.settings();
    const secrets = await data.secrets();
    const chatgpt = await runtime.chatgpt.status().catch(() => ({ connected: false as const }));
    return {
      version,
      setupDone: s.setupDone,
      botOn: s.botOn,
      whatsapp: { state: runtime.wa.state, reason: runtime.wa.reason ?? null, qr: runtime.wa.state === 'qr' && runtime.wa.qr ? qrSvg(runtime.wa.qr) : null, at: runtime.wa.at },
      ai: {
        provider: s.provider,
        model: s.model,
        ready: runtime.aiReady,
        error: runtime.aiError || null,
        hasKey: !!secrets.apiKey,
        chatgpt: chatgpt.connected ? { email: chatgpt.email ?? null, plan: chatgpt.plan ?? null } : null,
        login: runtime.login ? { state: runtime.login.state, error: runtime.login.error ?? null, userCode: runtime.login.session.userCode, url: runtime.login.session.verificationUrl } : null
      },
      audio: { on: s.audio, transcribes: runtime.transcribes, hasGroq: !!secrets.groqKey },
      counts: runtime.counts,
      activity: runtime.activity.slice(0, 15),
      dataDir: data.dir
    };
  }

  async function api(req: IncomingMessage, res: ServerResponse, path: string) {
    const method = req.method ?? 'GET';
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    // Cross-site requests are refused (the panel is same-origin; SameSite cookies plus this check).
    if (method !== 'GET') {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'bad_origin');
    }

    if (path === '/api/state' && method === 'GET') {
      const s = await data.settings();
      return send(200, { hasPassword: await data.hasPassword(), authed: await authed(req), setupDone: s.setupDone, lang: s.lang, version });
    }
    if (path === '/api/password/first' && method === 'POST') {
      if (await data.hasPassword()) throw new HttpError(409, 'already_set');
      const b = await readBody(req);
      const pw = str(b.password, 200) ?? '';
      if (pw.length < 8) throw new HttpError(400, 'short_password');
      await data.setPassword(pw);
      const lang = LANGS.includes(b.lang as Lang) ? (b.lang as Lang) : undefined;
      if (lang) await data.saveSettings({ lang });
      setCookie(req, res, await makeToken());
      return send(200, { ok: true });
    }
    if (path === '/api/login' && method === 'POST') {
      throttle(req);
      const b = await readBody(req);
      if (!(await data.checkPassword(str(b.password, 200) ?? ''))) {
        failed(req);
        throw new HttpError(401, 'wrong_password');
      }
      attempts.delete(ip(req));
      setCookie(req, res, await makeToken());
      return send(200, { ok: true });
    }
    if (path === '/api/logout' && method === 'POST') {
      setCookie(req, res, '', 0);
      return send(200, { ok: true });
    }

    // Everything below needs the owner's session.
    if (!(await authed(req))) throw new HttpError(401, 'login');

    if (path === '/api/status' && method === 'GET') return send(200, await status());
    if (path === '/api/settings' && method === 'GET') {
      const s = await data.settings();
      return send(200, { ...s, baseURL: s.baseURL || BASE_URLS[s.provider] || '', knowledge: await data.knowledge() });
    }
    if (path === '/api/settings' && method === 'PUT') {
      const b = await readBody(req, 600_000);
      const patch = cleanSettings(b);
      const before = await data.settings();
      // The first time the business is named, fill in the starting texts.
      if (patch.business && !before.persona && !patch.persona) {
        const lang = patch.lang ?? before.lang;
        patch.persona = persona(lang, patch.name ?? before.name, patch.business);
        if (!before.rules.length && !patch.rules) patch.rules = starterRules(lang);
        if (!before.handoffKeywords.length && !patch.handoffKeywords) Object.assign(patch, starterHandoff(lang));
      }
      if (patch.provider && patch.provider !== before.provider && patch.model === undefined) patch.model = '';
      await data.saveSettings(patch);
      if (typeof b.knowledge === 'string') await data.saveKnowledge(b.knowledge.slice(0, 200_000));
      else if (patch.business && !(await data.knowledge()).trim()) {
        const s = await data.settings();
        await data.saveKnowledge(starterKnowledge(s.lang, s.kind, s.business));
      }
      await runtime.refresh();
      return send(200, { ok: true });
    }
    if (path === '/api/secrets' && method === 'PUT') {
      const b = await readBody(req);
      const patch: { apiKey?: string; groqKey?: string } = {};
      if (typeof b.apiKey === 'string') patch.apiKey = b.apiKey.trim().slice(0, 400);
      if (typeof b.groqKey === 'string') patch.groqKey = b.groqKey.trim().slice(0, 400);
      await data.saveSecrets(patch);
      await runtime.refresh();
      return send(200, { ok: true });
    }
    if (path === '/api/ai/test' && method === 'POST') {
      try {
        return send(200, { ok: true, text: await runtime.testAi() });
      } catch (error) {
        return send(200, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    if (path === '/api/ai/chatgpt/login' && method === 'POST') return send(200, await runtime.startChatGPTLogin());
    if (path === '/api/ai/chatgpt/logout' && method === 'POST') {
      await runtime.chatgptLogout();
      return send(200, { ok: true });
    }
    if (path === '/api/ai/chatgpt/models' && method === 'GET') {
      try {
        return send(200, (await runtime.chatgpt.listModels()).map(m => ({ id: m.id, name: (m as { name?: string }).name ?? m.id })));
      } catch {
        return send(200, []);
      }
    }
    if (path === '/api/whatsapp/connect' && method === 'POST') {
      void runtime.startWhatsApp();
      return send(200, { ok: true });
    }
    if (path === '/api/whatsapp/logout' && method === 'POST') {
      await runtime.logoutWhatsApp();
      return send(200, { ok: true });
    }
    if (path === '/api/setup/done' && method === 'POST') {
      await data.saveSettings({ setupDone: true });
      await runtime.refresh();
      return send(200, { ok: true });
    }
    if (path === '/api/password' && method === 'PUT') {
      const b = await readBody(req);
      if (!(await data.checkPassword(str(b.current, 200) ?? ''))) throw new HttpError(401, 'wrong_password');
      const next = str(b.next, 200) ?? '';
      if (next.length < 8) throw new HttpError(400, 'short_password');
      await data.setPassword(next);
      setCookie(req, res, await makeToken());
      return send(200, { ok: true });
    }
    throw new HttpError(404, 'not_found');
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'same-origin');
    res.setHeader('x-frame-options', 'DENY');
    try {
      if (url.pathname === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, app: 'openbear', version }));
      }
      if (url.pathname.startsWith('/api/')) return await api(req, res, url.pathname);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method');
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-cache',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"
      });
      res.end(req.method === 'HEAD' ? undefined : PANEL_HTML);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) logger.error('panel request failed', error);
      if (!res.headersSent) res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error instanceof HttpError ? error.message : 'server_error' }));
    }
  });
}
