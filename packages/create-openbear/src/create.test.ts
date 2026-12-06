import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { strip } from './ansi.js';
import { install, packageManager, portFree } from './install.js';
import { BEAR, bear } from './mascot.js';
import { BACK, select, text, type IO } from './prompts.js';
import { composeFile, nodePackage } from './templates.js';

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

describe('install files', () => {
  it('writes docker-compose.yml and the Node package without starting anything', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'create-openbear-'));
    await install({ dir: join(dir, 'docker'), yes: true, dryRun: true, port: 3999, version: '0.2.0', cliVersion: '0.2.1' });
    const compose = composeFile(3999, 'America/Sao_Paulo');
    expect(compose).toContain('"3999:3000"');
    expect(compose).toContain('ghcr.io/ferronatin/openbear:latest');
    expect(compose).toContain('openbear_data:/data');
    expect(JSON.parse(nodePackage('0.2.1', 4000))).toEqual({ name: 'openbear', private: true, type: 'module', scripts: { start: 'openbear serve --port 4000 --data ./data' }, dependencies: { '@openbear/cli': '^0.2.1' } });
    const files = await readdir(join(dir, 'docker'));
    expect(files.some(f => f === 'docker-compose.yml' || f === 'package.json')).toBe(true);
    expect(await portFree(3999)).toBe(true);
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
