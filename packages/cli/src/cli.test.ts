import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './load.js';

describe('loadConfig', () => {
  it('loads a TypeScript config and the .env file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openbear-cli-'));
    await writeFile(join(dir, '.env'), 'OPENBEAR_TEST_VAR=hello\n');
    await writeFile(
      join(dir, 'openbear.config.ts'),
      `const cfg: { name: string; persona: string; model: { provider: 'openai'; model: string } } = {
  name: 'Bia', persona: 'p', model: { provider: 'openai', model: process.env.OPENBEAR_TEST_VAR ?? 'none' }
};
export default cfg;
`
    );
    const { config } = await loadConfig(dir);
    expect(config.name).toBe('Bia');
    expect(config.model.model).toBe('hello');
  });

  it('explains what to do when there is no config', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openbear-cli-'));
    await expect(loadConfig(dir)).rejects.toThrow('npx @openbear/cli init');
  });
});
