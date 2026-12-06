import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { strip } from './ansi.js';
import { packageManager, writeProject } from './install.js';
import { BEAR, bear } from './mascot.js';
import { BACK, select, text, type IO } from './prompts.js';
import { renderConfig, renderEnv, renderKnowledge, type Answers } from './templates.js';

const answers = (over: Partial<Answers> = {}): Answers => ({
  dir: '',
  lang: 'pt',
  business: 'Barbearia do Léo',
  name: 'Bia',
  kind: 'beauty',
  timezone: 'America/Sao_Paulo',
  provider: 'chatgpt',
  model: '',
  apiKey: '',
  owner: '5511999990000',
  groqKey: '',
  ...over
});

/** A fake terminal: keys go in, the drawn screens come out. */
function fakeTTY() {
  const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode(on: boolean) { input.isRaw = on; } });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 100 });
  let screen = '';
  output.on('data', d => (screen += d.toString()));
  const press = (...keys: string[]) => keys.forEach(k => input.write(k));
  return { io: { input, output } as unknown as IO, press, screen: () => strip(screen) };
}
const tick = () => new Promise(r => setTimeout(r, 30));

describe('templates', () => {
  it('writes a Portuguese ChatGPT project for a barbershop', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'create-openbear-'));
    const files = await writeProject(answers({ dir }), '0.2.0');
    expect(files.sort()).toEqual(['.env', 'knowledge.md', 'openbear.config.ts', 'package.json']);
    const config = await readFile(join(dir, 'openbear.config.ts'), 'utf8');
    expect(config).toContain(`model: { provider: "chatgpt" }`);
    expect(config).toContain('atendente virtual de Barbearia do Léo');
    expect(config).toContain('owners: ["5511999990000"]');
    expect(config).toContain('language: "pt-BR"');
    expect(await readFile(join(dir, 'knowledge.md'), 'utf8')).toContain('Corte + barba');
    expect(JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))).toMatchObject({ name: 'barbearia-do-leo', dependencies: { '@openbear/cli': '^0.2.0' } });
  });

  it('keeps API keys in .env only, and fits other providers and languages', () => {
    const a = answers({ provider: 'openrouter', model: 'openai/gpt-x', apiKey: 'sk-or-123', groqKey: 'gsk_1', lang: 'es', kind: 'food' });
    const config = renderConfig(a);
    expect(config).toContain('baseURL: "https://openrouter.ai/api/v1"');
    expect(config).not.toContain('sk-or-123');
    expect(config).toContain('Eres Bia');
    expect(renderEnv(a)).toBe('# Secrets: never commit this file.\nOPENBEAR_API_KEY=sk-or-123\nGROQ_API_KEY=gsk_1\n');
    expect(renderKnowledge(a)).toContain('## Menu');
  });
});

describe('prompts', () => {
  it('select: arrows, numbers, Enter and Esc', async () => {
    const t = fakeTTY();
    const p = select({ message: 'Qual IA?', options: [{ value: 'a', label: 'ChatGPT' }, { value: 'b', label: 'Claude' }, { value: 'c', label: 'Ollama' }], io: t.io, canGoBack: true });
    await tick();
    t.press('\u001b[B', '\u001b[B', '\u001b[B'); // wraps around to the first
    await tick();
    t.press('2');
    await tick();
    t.press('\r');
    expect(await p).toBe('b');
    expect(t.screen()).toContain('◇  Qual IA?\n│  Claude');

    const t2 = fakeTTY();
    const back = select({ message: 'x', options: [{ value: 1, label: 'um' }], io: t2.io, canGoBack: true });
    await tick();
    t2.press('\u001b');
    await new Promise(r => setTimeout(r, 600));
    expect(await back).toBe(BACK);
  });

  it('text: typing, backspace, validation and secrets', async () => {
    const t = fakeTTY();
    const p = text({ message: 'Seu WhatsApp', io: t.io, validate: v => (/^\d{10,}$/.test(v) ? undefined : 'Só números') });
    await tick();
    t.press('55abc');
    await tick();
    t.press('\r');
    await tick();
    expect(t.screen()).toContain('Só números');
    t.press('\u007f', '\u007f', '\u007f', '11999990000', '\r');
    expect(await p).toBe('5511999990000');

    const s = fakeTTY();
    const key = text({ message: 'Chave', io: s.io, secret: true });
    await tick();
    s.press('sk-ant-supersecret', '\r');
    expect(await key).toBe('sk-ant-supersecret');
    expect(s.screen()).not.toContain('supersecret');
    expect(s.screen()).toContain('sk-a••••');
  });
});

describe('the bear and the package manager', () => {
  it('draws the 16×12 bear in 6 lines and detects pnpm, yarn and bun', () => {
    expect(BEAR).toHaveLength(12);
    const art = bear().map(strip);
    expect(art).toHaveLength(6);
    expect(art.every(l => [...l].length === 16)).toBe(true);
    expect(packageManager('pnpm/9.1.0 npm/? node/v22')).toBe('pnpm');
    expect(packageManager('bun/1.2')).toBe('bun');
    expect(packageManager('')).toBe('npm');
  });
});
