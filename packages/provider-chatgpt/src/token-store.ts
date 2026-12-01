import { ChatGPTAuthError, refresh, type AuthOptions, type ChatGPTTokens } from './auth.js';
import type { SecretVault } from './vault.js';

const SECRET = 'chatgpt';
/** Refresh this long before the access token expires. */
export const REFRESH_MARGIN_MS = 5 * 60_000;

export class NotLoggedInError extends Error {
  constructor() {
    super('Not signed in to ChatGPT. Run `openbear login`.');
    this.name = 'NotLoggedInError';
  }
}

/** Keeps the tokens in the vault. Refresh tokens rotate, so concurrent callers share one refresh. */
export class TokenStore {
  private cache: ChatGPTTokens | null | undefined;
  private refreshing: Promise<ChatGPTTokens> | null = null;
  private revision = 0;

  constructor(
    private readonly vault: SecretVault,
    private readonly auth: AuthOptions
  ) {}

  async load(): Promise<ChatGPTTokens | null> {
    if (this.cache === undefined) {
      const rev = this.revision;
      const t = await this.vault.get<ChatGPTTokens>(SECRET);
      if (rev === this.revision) this.cache = t;
    }
    return this.cache ?? null;
  }

  async save(tokens: ChatGPTTokens): Promise<void> {
    this.revision++;
    this.cache = tokens;
    await this.vault.set(SECRET, tokens);
  }

  async clear(): Promise<void> {
    this.revision++;
    this.cache = null;
    await this.vault.delete(SECRET);
  }

  private refreshOnce(): Promise<ChatGPTTokens> {
    this.refreshing ??= (async () => {
      const current = await this.load();
      if (!current) throw new NotLoggedInError();
      const rev = this.revision;
      try {
        const next = await refresh(this.auth, current);
        if (rev !== this.revision) throw new ChatGPTAuthError('The login changed during the refresh. Try again.', 'cancelled');
        await this.save(next);
        return next;
      } catch (err) {
        if (err instanceof ChatGPTAuthError && err.kind === 'relogin') await this.clear();
        throw err;
      }
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /**
   * A valid access token, refreshed 5 minutes before it expires.
   * After a 401, pass the token that failed: if someone already refreshed it, the new one is reused.
   */
  async credentials(failedAccessToken?: string): Promise<{ accessToken: string; accountId: string }> {
    const t = await this.load();
    if (!t) throw new NotLoggedInError();
    const stale = failedAccessToken !== undefined && t.accessToken === failedAccessToken;
    const expiring = t.expiresAt - this.auth.now() <= REFRESH_MARGIN_MS;
    const fresh = stale || expiring ? await this.refreshOnce() : t;
    return { accessToken: fresh.accessToken, accountId: fresh.accountId };
  }
}
