#!/usr/bin/env node
import { createRequire } from 'node:module';
import { red } from './ansi.js';
import { install } from './install.js';
import type { Lang } from './templates.js';

const pkg = createRequire(import.meta.url)('../package.json') as { version: string; openbearCli?: string };

const HELP = `create-openbear ${pkg.version}: creates an OpenBear agent (AI for WhatsApp).

Usage:
  npm create openbear@latest [folder]
  npx create-openbear [folder] [options]

Options:
  --lang pt|en|es     Language of the agent and of the setup
  -y, --yes           No questions: defaults (ChatGPT login, folder "meu-openbear")
  --skip-install      Don't run npm install
  -v, --version
  -h, --help
`;

const argv = process.argv.slice(2);
if (argv.includes('-h') || argv.includes('--help')) {
  console.log(HELP);
  process.exit(0);
}
if (argv.includes('-v') || argv.includes('--version')) {
  console.log(pkg.version);
  process.exit(0);
}
let dir: string | undefined;
let lang: Lang | undefined;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--lang') {
    const v = argv[++i];
    if (v === 'pt' || v === 'en' || v === 'es') lang = v;
  } else if (!a.startsWith('-')) dir = a;
}

install({ dir, lang, yes: argv.includes('-y') || argv.includes('--yes'), skipInstall: argv.includes('--skip-install'), version: pkg.version, cliVersion: pkg.openbearCli ?? pkg.version }).catch(error => {
  process.stdout.write('\x1b[?25h');
  console.error(red(error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
