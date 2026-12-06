#!/usr/bin/env node
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { Agent, ConfigError, ConsoleChannel, FileStore, InMemoryStore, consoleLogger, createTranscriber, outboundToText, resolveConfig } from '@openbear/core';
import { ADMIN_HELP, AdminConsole } from './admin.js';
import { BerryChannel } from '@openbear/channel-berry';
import { loadConfig } from './load.js';
import { runInit } from './init.js';
import { explainAuthError, makeLLM, runLogin, runLogout, runModels } from './account.js';

const VERSION: string = createRequire(import.meta.url)('../package.json').version;

const HELP = `\x1b[35m🐻 OpenBear ${VERSION}\x1b[0m — open source AI agent for WhatsApp

Usage:
  openbear init [dir]      Create a new agent, step by step (same as: npm create openbear@latest)
  openbear chat            Talk to your agent in the terminal (nothing is sent to WhatsApp)
  openbear start           Connect to WhatsApp and start answering
  openbear login           Use your ChatGPT account instead of an API key (unofficial)
  openbear logout          Forget the ChatGPT login
  openbear models          Show the ChatGPT login and the models it offers

Options:
  -c, --config <file>      Config file (default: openbear.config.ts)
  --debug                  Verbose logs
  -v, --version
  -h, --help
`;

function parseArgs(argv: string[]) {
  const args = { cmd: argv[0], rest: [] as string[], config: undefined as string | undefined, debug: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-c' || a === '--config') args.config = argv[++i];
    else if (a === '--debug') args.debug = true;
    else args.rest.push(a);
  }
  return args;
}

async function main() {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === '-h' || argv[0] === '--help' || argv[0] === 'help') {
    console.log(HELP);
    return;
  }
  if (argv[0] === '-v' || argv[0] === '--version') {
    console.log(VERSION);
    return;
  }
  const args = parseArgs(argv);
  const logger = consoleLogger(args.debug ? 'debug' : 'info');

  if (args.cmd === 'init') {
    await runInit(args.rest[0]);
    return;
  }

  if (args.cmd === 'login') return runLogin();
  if (args.cmd === 'logout') return runLogout();
  if (args.cmd === 'models') return runModels();

  if (args.cmd !== 'chat' && args.cmd !== 'start') {
    console.error(`Unknown command "${args.cmd}".\n`);
    console.log(HELP);
    process.exitCode = 1;
    return;
  }

  const { config } = await loadConfig(process.cwd(), args.config);
  const resolved = resolveConfig(config);
  const llm = await makeLLM(resolved);
  const transcriber = createTranscriber(resolved);

  let agent: Agent;
  if (args.cmd === 'chat') {
    const channel = new ConsoleChannel({ botName: resolved.name, contactName: 'You' });
    agent = new Agent({ config, llm, store: new InMemoryStore(), channel, transcriber, logger: consoleLogger(args.debug ? 'debug' : 'warn') });
  } else {
    const wa = resolved.whatsapp ?? {};
    const dataDir = resolve(wa.dataDir ?? '.openbear/whatsapp');
    const channel = new BerryChannel({ sessionId: wa.sessionId, dataDir, authMethod: wa.authMethod, phoneNumber: wa.phoneNumber, logger, verbose: args.debug });
    agent = new Agent({ config, llm, store: new FileStore(resolve(resolved.memory.dir)), channel, transcriber, logger });
    logger.info('Connecting to WhatsApp…');
    if (resolved.media.audio && !transcriber) {
      logger.warn('Voice notes will not be understood: set GROQ_API_KEY (free at console.groq.com) or OPENAI_API_KEY in .env, or media.transcription in the config.');
    }
    const who = (id: string, name?: string) => `${name ? `${name} ` : ''}(${id.split('@')[0]})`;
    const short = (t: string) => (t.length > 120 ? `${t.slice(0, 117)}…` : t).replace(/\s+/g, ' ');
    agent.on('message.in', ({ contact, message }) =>
      logger.info(`← ${who(contact.id, contact.name)}: ${short([message.media ? `[${message.media.kind}]` : '', message.text || (message.selectedId ? `[option ${message.selectedId}]` : '')].filter(Boolean).join(' '))}`)
    );
    agent.on('message.out', ({ contact, message }) =>
      logger.info(`→ ${who(contact.id, contact.name)}: ${short(`${message.type === 'text' ? '' : `[${message.type}] `}${outboundToText(message)}`)}`)
    );
    agent.on('handoff', ({ contact, reason }) => logger.warn(`🙋 ${who(contact.id, contact.name)} needs a human: ${reason}. Use /chats, /send and /resume here.`));
  }

  const shutdown = async () => {
    await agent.stop().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await agent.start();
  if (args.cmd === 'start') {
    new AdminConsole(agent, () => void shutdown()).start();
    console.log(`\n${ADMIN_HELP}\n`);
  }
}

main().catch(err => {
  const auth = explainAuthError(err);
  if (auth) console.error(`\x1b[31m${auth}\x1b[0m`);
  else if (err instanceof ConfigError) console.error(`\x1b[31m${err.message}\x1b[0m`);
  else console.error(err instanceof Error ? `\x1b[31m${err.message}\x1b[0m` : err);
  process.exit(1);
});
