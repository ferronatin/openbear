import { createRequire } from 'node:module';

const VERSION: string = createRequire(import.meta.url)('../package.json').version;

/** `openbear init`: the same installer as `npm create openbear` (mascot, menus, npm install). */
export async function runInit(dir?: string) {
  const { install } = await import('create-openbear');
  await install({ dir: dir && dir !== '.' ? dir : undefined, version: VERSION, cliVersion: VERSION });
}
