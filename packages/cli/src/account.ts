import { resolve } from 'node:path';
import { ChatGPTAuthError, ChatGPTProvider } from '@openbear/provider-chatgpt';
import { createLLM, type LLM, type ResolvedConfig } from '@openbear/core';

const purple = (s: string) => `\x1b[35m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

export const SECRETS_DIR = '.openbear/secrets';

export const UNOFFICIAL_NOTICE = dim(
  'Heads-up: ChatGPT login uses OpenAI’s private Codex backend, not a public API. It can stop working at any time,\n' +
    'and powering a business bot with a personal ChatGPT plan may go against OpenAI’s terms. For production, prefer an API key.'
);

export function chatgptProvider(cfg?: Pick<ResolvedConfig, 'model'>): ChatGPTProvider {
  return new ChatGPTProvider({
    secretsDir: resolve(SECRETS_DIR),
    model: cfg?.model.model || undefined,
    reasoningEffort: cfg?.model.reasoningEffort
  });
}

/** Builds the model client for a resolved config, checking the ChatGPT login when needed. */
export async function makeLLM(cfg: ResolvedConfig): Promise<LLM> {
  if (cfg.model.provider !== 'chatgpt') return createLLM(cfg.model);
  const provider = chatgptProvider(cfg);
  const status = await provider.status();
  if (!status.connected) throw new Error('Not signed in to ChatGPT. Run `npx openbear login` first.');
  const wanted = cfg.model.model;
  if (!wanted) return provider;
  let available: string[] = [];
  try {
    available = (await provider.listModels()).map(m => m.id);
  } catch {
    return provider; // can't check: try the configured model anyway
  }
  if (!available.length || available.includes(wanted)) return provider;
  console.warn(
    `\x1b[33m⚠ The model "${wanted}" is not available on this ChatGPT account${status.plan ? ` (${status.plan})` : ''}.\x1b[0m\n` +
      `  Available: ${available.join(', ')}\n` +
      `  Using ${bold(available[0])} for now. Change "model" in openbear.config.ts (or remove it) to pick one.\n`
  );
  return chatgptProvider({ model: { ...cfg.model, model: available[0] } });
}

export async function runLogin() {
  const provider = chatgptProvider();
  const current = await provider.status();
  if (current.connected) {
    console.log(`Already signed in${current.email ? ` as ${bold(current.email)}` : ''}. Run ${bold('openbear logout')} to switch accounts.`);
    return;
  }
  console.log(`\n${purple('🐻 Sign in with ChatGPT')}\n`);
  console.log(UNOFFICIAL_NOTICE + '\n');
  const session = await provider.startLogin();
  console.log(`1. Open ${bold(session.verificationUrl)}`);
  console.log(`2. Sign in and type this code: ${purple(bold(session.userCode))}`);
  console.log(dim(`   The code expires in ${Math.round((session.expiresAt - Date.now()) / 60000)} minutes. Ctrl+C to cancel.\n`));
  process.once('SIGINT', () => {
    session.cancel();
    console.log('\nCancelled.');
    process.exit(130);
  });
  const who = await session.done;
  console.log(`\x1b[32m✓\x1b[0m Signed in${who.email ? ` as ${bold(who.email)}` : ''}${who.plan ? ` (${who.plan})` : ''}.`);
  try {
    const models = await provider.listModels();
    if (models.length) {
      console.log(`\nModels on this account: ${models.map(m => m.id).join(', ')}`);
      console.log(dim(`Without "model" in openbear.config.ts, ${models[0].id} is used.`));
    }
  } catch {
    /* listing is optional */
  }
  console.log(`\nIn openbear.config.ts: ${bold(`model: { provider: 'chatgpt' }`)}\n`);
}

export async function runLogout() {
  await chatgptProvider().logout();
  console.log('Signed out of ChatGPT. The saved tokens were deleted.');
}

export async function runModels() {
  const provider = chatgptProvider();
  const status = await provider.status();
  if (!status.connected) {
    console.log('Not signed in. Run `openbear login`.');
    return;
  }
  console.log(`Signed in${status.email ? ` as ${bold(status.email)}` : ''}${status.plan ? ` (${status.plan})` : ''}.`);
  for (const m of await provider.listModels()) console.log(`  ${m.id}${m.name !== m.id ? dim(`  ${m.name}`) : ''}`);
}

export function explainAuthError(err: unknown): string | undefined {
  if (!(err instanceof ChatGPTAuthError)) return undefined;
  switch (err.kind) {
    case 'expired':
      return 'The code expired before it was approved. Run `openbear login` again.';
    case 'disabled':
      return 'This account cannot use device-code login. Check that "device code" sign-in is enabled for Codex in your ChatGPT settings.';
    case 'relogin':
      return 'Your ChatGPT session ended. Run `openbear login` again.';
    default:
      return err.message;
  }
}
