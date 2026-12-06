import { existsSync } from 'node:fs';
import { consoleLogger } from '@openbear/core';
import { DataStore } from './data.js';
import { panelServer } from './http.js';
import { PanelRuntime } from './runtime.js';

export interface ServeOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  version: string;
  debug?: boolean;
}

const purple = (s: string) => `\x1b[38;2;139;109;255m${s}\x1b[39m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[22m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[22m`;

/** `openbear serve`: the panel where everything is set up (password, AI, knowledge, WhatsApp QR). */
export async function runServe(opts: ServeOptions) {
  const logger = consoleLogger(opts.debug ? 'debug' : 'info');
  const data = new DataStore(opts.dataDir);
  await data.init();
  const runtime = new PanelRuntime(data, logger);
  const server = panelServer({ data, runtime, logger, version: opts.version });
  const port = opts.port ?? (Number(process.env.PORT) || 3000);
  const host = opts.host ?? process.env.HOST ?? '0.0.0.0';

  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, ok);
  });
  const url = `http://localhost:${port}`;
  console.log(`\n  ${purple('▄▀▀█▄▄▄▄▄▄▄▄█▀▀▄')}\n  ${purple('▀█▀██████████▀█▀')}   ${bold('OpenBear')} ${dim(opts.version)}\n  ${purple(' ███▀▀████▀▀███ ')}   ${bold(`Painel: ${url}`)}\n  ${purple(' ███▀▀▀▀▀▀▀▀███ ')}   ${dim(`Dados: ${data.dir}`)}\n  ${purple('  ▀██████████▀  ')}\n`);

  // Keeps WhatsApp connected after a restart once it has been linked (or the setup is done).
  const settings = await data.settings();
  if (settings.setupDone || existsSync(data.path('whatsapp'))) void runtime.startWhatsApp();
  else await runtime.applyAi();

  const shutdown = async () => {
    server.close();
    await runtime.stopWhatsApp();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return { server, runtime, data, url };
}
