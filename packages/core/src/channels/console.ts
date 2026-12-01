import { createInterface, type Interface } from 'node:readline';
import type { Channel, ContactId, InboundHandler, OptionItem, OutboundMessage } from '../types.js';

export interface ConsoleChannelOptions {
  /** Contact id used for you in the terminal. Default `console-user`. */
  contactId?: string;
  contactName?: string;
  botName?: string;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}

const purple = (s: string) => `\x1b[35m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

/** Chat with your agent in the terminal. Options are numbered; type the number to pick one. */
export class ConsoleChannel implements Channel {
  readonly name = 'terminal';
  private rl?: Interface;
  private lastOptions: OptionItem[] = [];
  private readonly id: string;

  constructor(private readonly opts: ConsoleChannelOptions = {}) {
    this.id = opts.contactId ?? 'console-user';
  }

  addressFor(digits: string): ContactId {
    return digits;
  }

  private write(s: string) {
    (this.opts.output ?? process.stdout).write(s);
  }

  async start(onMessage: InboundHandler): Promise<void> {
    this.rl = createInterface({ input: this.opts.input ?? process.stdin, output: this.opts.output ?? process.stdout, terminal: false });
    this.write(dim('Type a message and press Enter. /exit to quit.\n\n'));
    let n = 0;
    this.rl.on('line', line => {
      const text = line.trim();
      if (!text) return;
      if (/^\/(exit|quit|sair)$/i.test(text)) {
        this.rl?.close();
        process.kill(process.pid, 'SIGINT'); // same clean shutdown as Ctrl+C
        return;
      }
      const pick = /^\d+$/.test(text) ? this.lastOptions[Number(text) - 1] : undefined;
      void onMessage({
        id: `console-${++n}`,
        from: this.id,
        name: this.opts.contactName,
        text: pick ? pick.title : text,
        selectedId: pick?.id,
        timestamp: Date.now()
      });
    });
  }

  async send(to: ContactId, message: OutboundMessage): Promise<void> {
    const who = purple(`${this.opts.botName ?? 'OpenBear'}${to !== this.id ? ` → ${to}` : ''}`);
    if (message.type === 'text') {
      this.write(`${who}: ${message.text}\n\n`);
      return;
    }
    const options = message.type === 'buttons' ? message.buttons : message.sections.flatMap(s => s.rows);
    this.lastOptions = options;
    const lines = options.map((o, i) => `  ${i + 1}. ${o.title}${o.description ? dim(` — ${o.description}`) : ''}`);
    this.write(`${who}: ${message.text}\n${lines.join('\n')}\n${dim('(type the number to pick)')}\n\n`);
  }

  async setTyping(): Promise<void> {}

  async stop(): Promise<void> {
    this.rl?.close();
  }
}
