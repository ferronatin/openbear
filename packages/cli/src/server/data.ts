import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export type Provider = 'chatgpt' | 'anthropic' | 'openai' | 'openrouter' | 'ollama';
export type Lang = 'pt' | 'en' | 'es';
export type Kind = 'beauty' | 'food' | 'store' | 'health' | 'other';

/** Everything the panel configures. Secrets (API keys) live apart, in secrets.json. */
export interface Settings {
  lang: Lang;
  business: string;
  name: string;
  kind: Kind;
  persona: string;
  timezone: string;
  provider: Provider;
  model: string;
  baseURL: string;
  owners: string[];
  rules: string[];
  handoffKeywords: string[];
  handoffMessage: string;
  images: boolean;
  audio: boolean;
  /** The bot answers customers (false = it only records messages). */
  botOn: boolean;
  /** The first-run wizard is finished. */
  setupDone: boolean;
}

export interface Secrets {
  apiKey?: string;
  groqKey?: string;
}

export const BASE_URLS: Partial<Record<Provider, string>> = {
  openrouter: 'https://openrouter.ai/api/v1',
  ollama: 'http://localhost:11434/v1'
};

export function defaultSettings(lang: Lang = 'pt'): Settings {
  return {
    lang,
    business: '',
    name: 'Bia',
    kind: 'other',
    persona: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
    provider: 'chatgpt',
    model: '',
    baseURL: '',
    owners: [],
    rules: [],
    handoffKeywords: [],
    handoffMessage: '',
    images: true,
    audio: true,
    botOn: true,
    setupDone: false
  };
}

/** The data folder: OPENBEAR_DATA, /data in Docker, or ~/.openbear. */
export function dataDir(env = process.env) {
  if (env.OPENBEAR_DATA) return resolve(env.OPENBEAR_DATA);
  if (existsSync('/.dockerenv') && existsSync('/data')) return '/data';
  return join(homedir(), '.openbear');
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return { ...fallback, ...JSON.parse(await readFile(file, 'utf8')) };
  } catch {
    return fallback;
  }
}

/** Writes through a temp file so a crash never leaves half a JSON. */
async function writeJson(file: string, value: unknown, secret = false) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, secret ? { mode: 0o600 } : undefined);
  await rename(tmp, file);
  if (secret) await chmod(file, 0o600).catch(() => undefined);
}

export class DataStore {
  readonly dir: string;
  private settingsCache?: Settings;

  constructor(dir = dataDir()) {
    this.dir = dir;
  }

  path(...p: string[]) {
    return join(this.dir, ...p);
  }

  async init() {
    await mkdir(this.dir, { recursive: true });
  }

  async settings(): Promise<Settings> {
    this.settingsCache ??= await readJson(this.path('settings.json'), defaultSettings());
    return this.settingsCache;
  }

  async saveSettings(patch: Partial<Settings>) {
    const next = { ...(await this.settings()), ...patch };
    await writeJson(this.path('settings.json'), next);
    this.settingsCache = next;
    return next;
  }

  async secrets(): Promise<Secrets> {
    return readJson<Secrets>(this.path('secrets.json'), {});
  }

  async saveSecrets(patch: Secrets) {
    const next = { ...(await this.secrets()), ...patch };
    for (const k of Object.keys(next) as (keyof Secrets)[]) if (!next[k]) delete next[k];
    await writeJson(this.path('secrets.json'), next, true);
    return next;
  }

  async knowledge(): Promise<string> {
    try {
      return await readFile(this.path('knowledge.md'), 'utf8');
    } catch {
      return '';
    }
  }

  async saveKnowledge(text: string) {
    await writeFile(this.path('knowledge.md'), text);
  }

  /* ---------- the panel password ---------- */

  async admin(): Promise<{ hash?: string; salt?: string; secret: string }> {
    const a = await readJson<{ hash?: string; salt?: string; secret?: string }>(this.path('admin.json'), {});
    if (!a.secret) {
      a.secret = randomBytes(32).toString('hex');
      await writeJson(this.path('admin.json'), a, true);
    }
    return a as { hash?: string; salt?: string; secret: string };
  }

  async hasPassword() {
    return !!(await this.admin()).hash;
  }

  async setPassword(password: string) {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    // A new password also signs everyone else out (new session secret).
    await writeJson(this.path('admin.json'), { hash, salt, secret: randomBytes(32).toString('hex') }, true);
  }

  async checkPassword(password: string) {
    const a = await this.admin();
    if (!a.hash || !a.salt) return false;
    const got = scryptSync(password, a.salt, 64);
    const want = Buffer.from(a.hash, 'hex');
    return got.length === want.length && timingSafeEqual(got, want);
  }
}
