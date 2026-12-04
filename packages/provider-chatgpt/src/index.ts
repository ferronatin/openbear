import { join } from 'node:path';
import type { CompletionRequest, CompletionResult, LLM, Transcriber } from '@openbear/core';
import {
  ChatGPTAuthError,
  DEVICE_CODE_TTL_MS,
  authOptions,
  exchangeForTokens,
  requestDeviceCode,
  waitForApproval,
  type AuthOptions,
  type ChatGPTTokens
} from './auth.js';
import { ChatGPTClient, type ChatGPTClientOptions, type ModelInfo } from './client.js';
import { TokenStore } from './token-store.js';
import { FileVault, type SecretVault } from './vault.js';

export { ChatGPTAuthError, type ChatGPTTokens } from './auth.js';
export { ChatGPTApiError, UsageLimitError, type ModelInfo } from './client.js';
export { NotLoggedInError } from './token-store.js';
export { FileVault, MemoryVault, type SecretVault } from './vault.js';

export interface LoginSession {
  /** Code the user types on the verification page. */
  userCode: string;
  verificationUrl: string;
  expiresAt: number;
  /** Resolves when the user approves; rejects on expiry or cancel. */
  done: Promise<{ accountId: string; email?: string; plan?: string }>;
  cancel(): void;
}

export interface ChatGPTProviderOptions {
  /** Where the encrypted tokens live. Default `.openbear/secrets`. */
  secretsDir?: string;
  vault?: SecretVault;
  /** Model id; when empty, the first model your account offers is used. */
  model?: string;
  /** Optional reasoning effort for models that support it: "low" | "medium" | "high". */
  reasoningEffort?: string;
  auth?: Partial<AuthOptions>;
  client?: ChatGPTClientOptions;
}

/**
 * Uses the ChatGPT plan of whoever signs in (device-code login, no API key).
 * Unofficial: it relies on the same private backend as the Codex CLI and can break without notice.
 */
export class ChatGPTProvider implements LLM {
  readonly id: string;
  private readonly auth: AuthOptions;
  private readonly tokens: TokenStore;
  private readonly client: ChatGPTClient;
  private loginAbort: AbortController | null = null;
  private models: { at: number; list: ModelInfo[] } | null = null;

  constructor(private readonly opts: ChatGPTProviderOptions = {}) {
    this.auth = authOptions(opts.auth);
    this.tokens = new TokenStore(opts.vault ?? new FileVault(opts.secretsDir ?? join('.openbear', 'secrets')), this.auth);
    this.client = new ChatGPTClient(this.tokens, { now: this.auth.now, ...opts.client });
    this.id = `chatgpt:${opts.model || 'auto'}`;
  }

  async status(): Promise<{ connected: false } | { connected: true; accountId: string; email?: string; plan?: string; expiresAt: number }> {
    const t = await this.tokens.load();
    return t ? { connected: true, accountId: t.accountId, email: t.email, plan: t.plan, expiresAt: t.expiresAt } : { connected: false };
  }

  /** Starts the device-code login. Show `userCode` and `verificationUrl` to the user, then await `done`. */
  async startLogin(): Promise<LoginSession> {
    this.loginAbort?.abort();
    const ac = new AbortController();
    this.loginAbort = ac;
    const code = await requestDeviceCode(this.auth, ac.signal);
    const done = (async () => {
      const grant = await waitForApproval(this.auth, code, ac.signal);
      const tokens: ChatGPTTokens = await exchangeForTokens(this.auth, grant, ac.signal);
      if (ac.signal.aborted) throw new ChatGPTAuthError('Login cancelled.', 'cancelled');
      await this.tokens.save(tokens);
      this.models = null;
      return { accountId: tokens.accountId, email: tokens.email, plan: tokens.plan };
    })();
    done.catch(() => undefined);
    return {
      userCode: code.userCode,
      verificationUrl: `${this.auth.issuer}/codex/device`,
      expiresAt: this.auth.now() + DEVICE_CODE_TTL_MS,
      done,
      cancel: () => ac.abort()
    };
  }

  async logout(): Promise<void> {
    this.loginAbort?.abort();
    this.models = null;
    await this.tokens.clear();
  }

  async listModels(): Promise<ModelInfo[]> {
    if (this.models && this.auth.now() - this.models.at < 10 * 60_000) return this.models.list;
    const list = await this.client.listModels();
    this.models = { at: this.auth.now(), list };
    return list;
  }

  /** The default model comes from the account's own list, never a hard-coded name. */
  private async model(): Promise<string> {
    if (this.opts.model) return this.opts.model;
    const first = (await this.listModels())[0];
    if (!first) throw new ChatGPTAuthError('Your ChatGPT account returned no models.', 'http');
    return first.id;
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    return this.client.complete(req, await this.model(), this.opts.reasoningEffort);
  }

  /** Voice notes to text with the same signed-in ChatGPT plan (no API key). */
  transcriber(language?: string): Transcriber {
    return { id: 'chatgpt', transcribe: (audio, mimetype) => this.client.transcribe(audio, mimetype, language) };
  }
}
