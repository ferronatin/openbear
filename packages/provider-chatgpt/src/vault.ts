import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Somewhere to keep the ChatGPT tokens. */
export interface SecretVault {
  get<T>(name: string): Promise<T | null>;
  set(name: string, value: unknown): Promise<void>;
  delete(name: string): Promise<void>;
}

function decodeKey(value: string): Buffer {
  const v = value.trim();
  for (const buf of [/^[0-9a-fA-F]{64}$/.test(v) ? Buffer.from(v, 'hex') : null, Buffer.from(v, 'base64')]) {
    if (buf && buf.length === 32) return buf;
  }
  throw new Error('OPENBEAR_MASTER_KEY must be 32 bytes (base64, or 64 hex characters).');
}

/** Uses OPENBEAR_MASTER_KEY when set; otherwise creates `<dir>/master.key` (mode 600) on first use. */
export async function loadOrCreateKey(dir: string, envKey = process.env.OPENBEAR_MASTER_KEY): Promise<Buffer> {
  if (envKey) return decodeKey(envKey);
  const file = join(dir, 'master.key');
  try {
    return decodeKey(await readFile(file, 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  await mkdir(dir, { recursive: true });
  const key = randomBytes(32);
  await writeFile(file, key.toString('base64'), { mode: 0o600 });
  await chmod(file, 0o600).catch(() => undefined);
  return key;
}

export function seal(key: Buffer, value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
}

export function open<T>(key: Buffer, text: string): T {
  const env = JSON.parse(text) as { iv: string; tag: string; data: string };
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(env.data, 'base64')), decipher.final()]).toString('utf8')) as T;
}

/** AES-256-GCM encrypted files: `<dir>/<name>.enc`, mode 600, atomic writes. */
export class FileVault implements SecretVault {
  private keyPromise?: Promise<Buffer>;
  constructor(
    private readonly dir: string,
    private readonly envKey?: string
  ) {}

  private key() {
    this.keyPromise ??= loadOrCreateKey(this.dir, this.envKey ?? process.env.OPENBEAR_MASTER_KEY);
    return this.keyPromise;
  }

  private file(name: string) {
    if (!/^[a-z0-9_-]{1,40}$/.test(name)) throw new Error('Invalid secret name.');
    return join(this.dir, `${name}.enc`);
  }

  async get<T>(name: string): Promise<T | null> {
    try {
      return open<T>(await this.key(), await readFile(this.file(name), 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async set(name: string, value: unknown): Promise<void> {
    const key = await this.key();
    await mkdir(this.dir, { recursive: true });
    const file = this.file(name);
    await writeFile(`${file}.tmp`, seal(key, value), { mode: 0o600 });
    await rename(`${file}.tmp`, file);
    await chmod(file, 0o600).catch(() => undefined);
  }

  async delete(name: string): Promise<void> {
    await rm(this.file(name), { force: true });
  }
}

/** In-memory vault for tests. */
export class MemoryVault implements SecretVault {
  private readonly map = new Map<string, string>();
  async get<T>(name: string) {
    const v = this.map.get(name);
    return v ? (JSON.parse(v) as T) : null;
  }
  async set(name: string, value: unknown) {
    this.map.set(name, JSON.stringify(value));
  }
  async delete(name: string) {
    this.map.delete(name);
  }
}
