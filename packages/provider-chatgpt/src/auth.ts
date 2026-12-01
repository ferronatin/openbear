/**
 * "Sign in with ChatGPT" through OpenAI's device-code flow, the same one the Codex CLI uses.
 * This is NOT a public, documented API: it can change or stop working at any time.
 */

export const ISSUER = 'https://auth.openai.com';
/** Public OAuth client id of the Codex CLI. */
export const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
export const DEVICE_CODE_TTL_MS = 15 * 60 * 1000;

export type FetchFn = typeof fetch;

export type ChatGPTAuthErrorKind = 'disabled' | 'expired' | 'cancelled' | 'relogin' | 'http' | 'network';

export class ChatGPTAuthError extends Error {
  constructor(
    message: string,
    readonly kind: ChatGPTAuthErrorKind,
    readonly status?: number
  ) {
    super(message);
    this.name = 'ChatGPTAuthError';
  }
}

export interface AuthOptions {
  issuer: string;
  clientId: string;
  fetch: FetchFn;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  now: () => number;
}

export function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ChatGPTAuthError('Login cancelled.', 'cancelled'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ChatGPTAuthError('Login cancelled.', 'cancelled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function authOptions(overrides: Partial<AuthOptions> = {}): AuthOptions {
  return { issuer: ISSUER, clientId: CLIENT_ID, fetch: (...a) => globalThis.fetch(...a), sleep: sleepFor, now: Date.now, ...overrides };
}

export interface ChatGPTTokens {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  accountId: string;
  /** Epoch ms. */
  expiresAt: number;
  email?: string;
  plan?: string;
}

export interface DeviceCode {
  deviceAuthId: string;
  userCode: string;
  intervalSec: number;
}

interface DeviceGrant {
  authorizationCode: string;
  codeVerifier: string;
}

export function jwtClaims(token: string | undefined): Record<string, unknown> {
  const payload = token?.split('.')[1];
  if (!payload) return {};
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function authClaim(token: string | undefined): Record<string, unknown> {
  const c = jwtClaims(token)['https://api.openai.com/auth'];
  return c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const v: unknown = await res.json();
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function post(o: AuthOptions, path: string, body: { json?: unknown; form?: Record<string, string> }, signal?: AbortSignal): Promise<Response> {
  const isForm = !!body.form;
  try {
    return await o.fetch(`${o.issuer}${path}`, {
      method: 'POST',
      headers: { 'content-type': isForm ? 'application/x-www-form-urlencoded' : 'application/json' },
      body: isForm ? new URLSearchParams(body.form).toString() : JSON.stringify(body.json ?? {}),
      signal
    });
  } catch (err) {
    if (signal?.aborted) throw new ChatGPTAuthError('Login cancelled.', 'cancelled');
    throw new ChatGPTAuthError(`Network error talking to ${o.issuer}: ${(err as Error).message}`, 'network');
  }
}

/** Step 1: get a short code for the user to type at auth.openai.com/codex/device. */
export async function requestDeviceCode(o: AuthOptions, signal?: AbortSignal): Promise<DeviceCode> {
  const res = await post(o, '/api/accounts/deviceauth/usercode', { json: { client_id: o.clientId } }, signal);
  if (res.status === 404) throw new ChatGPTAuthError('Device-code login is not available for this account.', 'disabled', 404);
  if (!res.ok) throw new ChatGPTAuthError(`Could not request a login code (HTTP ${res.status}).`, 'http', res.status);
  const j = await readJson(res);
  const deviceAuthId = str(j.device_auth_id);
  const userCode = str(j.user_code) ?? str(j.usercode);
  if (!deviceAuthId || !userCode) throw new ChatGPTAuthError('Unexpected response when requesting the login code.', 'http', res.status);
  const interval = Number(j.interval ?? 5);
  return { deviceAuthId, userCode, intervalSec: Number.isFinite(interval) && interval > 0 ? interval : 5 };
}

/** Step 2: wait until the user approves. 403/404 mean "not yet". */
export async function waitForApproval(o: AuthOptions, code: DeviceCode, signal?: AbortSignal, ttlMs = DEVICE_CODE_TTL_MS): Promise<DeviceGrant> {
  const deadline = o.now() + ttlMs;
  for (;;) {
    if (signal?.aborted) throw new ChatGPTAuthError('Login cancelled.', 'cancelled');
    if (o.now() > deadline) throw new ChatGPTAuthError('The login code expired. Run the login again.', 'expired');
    const res = await post(o, '/api/accounts/deviceauth/token', { json: { device_auth_id: code.deviceAuthId, user_code: code.userCode } }, signal);
    if (res.ok) {
      const j = await readJson(res);
      const authorizationCode = str(j.authorization_code);
      const codeVerifier = str(j.code_verifier);
      if (!authorizationCode || !codeVerifier) throw new ChatGPTAuthError('Unexpected response while waiting for approval.', 'http', res.status);
      return { authorizationCode, codeVerifier };
    }
    if (res.status !== 403 && res.status !== 404) throw new ChatGPTAuthError(`Login failed while waiting for approval (HTTP ${res.status}).`, 'http', res.status);
    await o.sleep(code.intervalSec * 1000, signal);
  }
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
}

export function toTokens(r: TokenResponse, now: number, previous?: ChatGPTTokens): ChatGPTTokens {
  const accessToken = r.access_token ?? previous?.accessToken;
  const refreshToken = r.refresh_token ?? previous?.refreshToken;
  const idToken = r.id_token ?? previous?.idToken ?? '';
  if (!accessToken || !refreshToken) throw new ChatGPTAuthError('Incomplete token response.', 'http');
  const accountId = str(authClaim(r.id_token).chatgpt_account_id) ?? str(authClaim(accessToken).chatgpt_account_id) ?? previous?.accountId;
  if (!accountId) throw new ChatGPTAuthError('No ChatGPT account id in the token.', 'http');
  const exp = jwtClaims(accessToken).exp;
  const expiresAt = typeof exp === 'number' ? exp * 1000 : typeof r.expires_in === 'number' ? now + r.expires_in * 1000 : now + 55 * 60_000;
  const email = str(jwtClaims(idToken).email) ?? previous?.email;
  const plan = str(authClaim(idToken).chatgpt_plan_type) ?? str(authClaim(accessToken).chatgpt_plan_type) ?? previous?.plan;
  return { accessToken, refreshToken, idToken, accountId, expiresAt, ...(email ? { email } : {}), ...(plan ? { plan } : {}) };
}

/** Step 3: trade the approval for tokens. */
export async function exchangeForTokens(o: AuthOptions, grant: DeviceGrant, signal?: AbortSignal): Promise<ChatGPTTokens> {
  const res = await post(
    o,
    '/oauth/token',
    {
      form: {
        grant_type: 'authorization_code',
        code: grant.authorizationCode,
        code_verifier: grant.codeVerifier,
        client_id: o.clientId,
        redirect_uri: `${o.issuer}/deviceauth/callback`
      }
    },
    signal
  );
  if (!res.ok) throw new ChatGPTAuthError(`Could not exchange the login code for tokens (HTTP ${res.status}).`, 'http', res.status);
  return toTokens((await readJson(res)) as TokenResponse, o.now());
}

const PERMANENT = new Set(['refresh_token_expired', 'refresh_token_reused', 'refresh_token_invalidated', 'invalid_grant']);

/** Refresh tokens rotate: only one refresh may run at a time (TokenStore takes care of it). */
export async function refresh(o: AuthOptions, current: ChatGPTTokens): Promise<ChatGPTTokens> {
  const res = await post(o, '/oauth/token', { json: { client_id: o.clientId, grant_type: 'refresh_token', refresh_token: current.refreshToken } });
  if (!res.ok) {
    const body = await readJson(res);
    const err = body.error;
    const code = typeof err === 'string' ? err : err && typeof err === 'object' ? String((err as Record<string, unknown>).code ?? (err as Record<string, unknown>).type ?? '') : String(body.code ?? '');
    if (PERMANENT.has(code) || res.status === 400 || res.status === 401) {
      throw new ChatGPTAuthError('Your ChatGPT session expired. Run `openbear login` again.', 'relogin', res.status);
    }
    throw new ChatGPTAuthError(`Could not refresh the ChatGPT session (HTTP ${res.status}).`, 'http', res.status);
  }
  return toTokens((await readJson(res)) as TokenResponse, o.now(), current);
}
