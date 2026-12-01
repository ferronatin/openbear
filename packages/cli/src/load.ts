import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createJiti } from 'jiti';
import type { OpenBearConfig } from '@openbear/core';

const CANDIDATES = ['openbear.config.ts', 'openbear.config.mts', 'openbear.config.js', 'openbear.config.mjs'];

export function findConfigFile(cwd = process.cwd()): string | undefined {
  for (const name of CANDIDATES) {
    const p = resolve(cwd, name);
    if (existsSync(p)) return p;
  }
  return undefined;
}

/** Loads `.env` (if present) and the project's openbear.config file. TypeScript works out of the box. */
export async function loadConfig(cwd = process.cwd(), file?: string): Promise<{ config: OpenBearConfig; path: string }> {
  const envPath = resolve(cwd, '.env');
  if (existsSync(envPath)) {
    try {
      process.loadEnvFile(envPath);
    } catch {
      /* older Node: ignore, vars may come from the shell */
    }
  }
  const path = file ? resolve(cwd, file) : findConfigFile(cwd);
  if (!path || !existsSync(path)) {
    throw new Error('No openbear.config.ts found here. Run `npx @openbear/cli init` first.');
  }
  const jiti = createJiti(import.meta.url, { interopDefault: true, moduleCache: false });
  const mod = (await jiti.import(path)) as { default?: OpenBearConfig } | OpenBearConfig;
  const config = (mod && typeof mod === 'object' && 'default' in mod && mod.default ? mod.default : mod) as OpenBearConfig;
  return { config, path };
}
