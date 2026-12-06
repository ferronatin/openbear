#!/usr/bin/env node
import { createRequire } from 'node:module';
import { red } from './ansi.js';
import { install } from './install.js';
import type { Lang } from './templates.js';

const pkg = createRequire(import.meta.url)('../package.json') as { version: string; openbearCli?: string };

const HELP = `create-openbear ${pkg.version}: installs OpenBear (AI for WhatsApp) and opens its panel.

Usage:
  npm create openbear@latest [folder]
  npx create-openbear [folder] [options]

Options:
  --lang pt|en|es     Language of the installer
  --port <n>          Port of the panel (default 3000)
  -y, --yes           No questions: Docker if it's running, Node otherwise, in ~/openbear
  -v, --version
  -h, --help

On a server (VPS): curl -fsSL https://raw.githubusercontent.com/ferronatin/openbear/main/install.sh | sudo bash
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
let port: number | undefined;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--lang') {
    const v = argv[++i];
    if (v === 'pt' || v === 'en' || v === 'es') lang = v;
  } else if (a === '--port') port = Number(argv[++i]) || undefined;
  else if (!a.startsWith('-')) dir = a;
}

install({ dir, lang, port, dryRun: argv.includes('--dry-run'), yes: argv.includes('-y') || argv.includes('--yes'), version: pkg.version, cliVersion: pkg.openbearCli ?? pkg.version }).catch(error => {
  process.stdout.write('\x1b[?25h');
  console.error(red(error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
