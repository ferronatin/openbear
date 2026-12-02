import { createInterface } from 'node:readline';
import type { Agent, ContactState } from '@openbear/core';

const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const purple = (s: string) => `\x1b[35m${s}\x1b[0m`;

export const ADMIN_HELP = `${purple('🐻 Owner commands')} ${dim('(type them here while the bot runs)')}
  ${bold('/chats')}                       recent conversations, numbered
  ${bold('/history <chat>')}              last messages of a chat
  ${bold('/pause <chat> [minutes]')}      bot stays quiet there (you answer on WhatsApp)
  ${bold('/resume <chat>')}               bot answers again
  ${bold('/send <chat> <text>')}          reply as the team, from here
  ${bold('/status')}                      model, voice notes, paused chats
  ${bold('/quit')}                        stop the bot
${dim('<chat> is the number from /chats, part of the phone/ID, or part of the name.')}`;

const userPart = (id: string) => id.split('@')[0];

function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

/** Reads owner commands from the terminal where `openbear start` runs. */
export class AdminConsole {
  private listed: ContactState[] = [];

  constructor(
    private readonly agent: Agent,
    private readonly onQuit: () => void,
    private readonly print: (line: string) => void = line => console.log(line)
  ) {}

  start(input: NodeJS.ReadableStream = process.stdin) {
    const rl = createInterface({ input, terminal: false });
    rl.on('line', line => {
      void this.run(line).catch(error => this.print(`\x1b[31m${error instanceof Error ? error.message : String(error)}\x1b[0m`));
    });
    return rl;
  }

  /** Finds a chat by list number, phone/ID fragment or name fragment. */
  async find(ref: string): Promise<ContactState | undefined> {
    const all = await this.agent.contacts();
    const n = Number(ref);
    if (Number.isInteger(n) && n >= 1 && n <= this.listed.length && ref.length <= 3) {
      return all.find(c => c.id === this.listed[n - 1].id) ?? this.listed[n - 1];
    }
    const digits = ref.replace(/\D/g, '');
    const low = ref.toLowerCase();
    return (
      all.find(c => c.id === ref) ??
      (digits.length >= 4 ? all.find(c => userPart(c.id).includes(digits)) : undefined) ??
      all.find(c => c.name?.toLowerCase().includes(low))
    );
  }

  async run(line: string) {
    const text = line.trim();
    if (!text) return;
    if (!text.startsWith('/')) {
      this.print(dim('Commands start with /. Type /help.'));
      return;
    }
    const [cmdRaw, ...rest] = text.split(/\s+/);
    const cmd = cmdRaw.toLowerCase();
    const needChat = async () => {
      const ref = rest[0];
      if (!ref) throw new Error(`Usage: ${cmd} <chat>. Use /chats to see the numbers.`);
      const c = await this.find(ref);
      if (!c) throw new Error(`No chat matches "${ref}". Use /chats.`);
      return c;
    };
    const label = (c: ContactState) => `${c.name ? `${c.name} ` : ''}${dim(`(${userPart(c.id)})`)}`;

    switch (cmd) {
      case '/help':
      case '/?':
        this.print(ADMIN_HELP);
        return;
      case '/chats':
      case '/list': {
        this.listed = (await this.agent.contacts()).slice(0, 20);
        if (!this.listed.length) return this.print('No conversations yet. 🐻');
        const now = Date.now();
        this.listed.forEach((c, i) => {
          const last = c.history[c.history.length - 1];
          const preview = last ? `${last.role === 'user' ? '←' : '→'} ${last.content.replace(/\s+/g, ' ').slice(0, 50)}` : '';
          const paused = this.agent.isPaused(c) ? ` ${bold('⏸ paused')} ${dim(`${ago((c.pausedUntil ?? now) - now)} left`)}` : '';
          this.print(`${bold(String(i + 1).padStart(2))}. ${label(c)} ${dim(`· ${ago(now - c.updatedAt)} ago`)}${paused}\n     ${dim(preview)}`);
        });
        return;
      }
      case '/history': {
        const c = await needChat();
        const lines = c.history.slice(-10).map(m => `${m.role === 'user' ? '←' : '→'} ${m.content}`);
        this.print(`${label(c)}\n${lines.join('\n') || dim('(empty)')}`);
        return;
      }
      case '/pause': {
        const c = await needChat();
        const minutes = Number(rest[1]) > 0 ? Number(rest[1]) : this.agent.config.handoff.pauseMinutes;
        await this.agent.pause(c.id, minutes);
        this.print(`⏸  Bot paused for ${label(c)} for ${minutes} min. Answer them on WhatsApp or with /send.`);
        return;
      }
      case '/resume': {
        const c = await needChat();
        await this.agent.resume(c.id);
        this.print(`▶️  Bot is answering ${label(c)} again.`);
        return;
      }
      case '/send': {
        const c = await needChat();
        const message = text.slice(text.indexOf(rest[0]) + rest[0].length).trim();
        if (!message) throw new Error('Usage: /send <chat> <text>');
        await this.agent.sendManual(c.id, message);
        this.print(`✓ Sent to ${label(c)}.${this.agent.isPaused(c) ? '' : dim(' Tip: /pause it so the bot doesn’t answer over you.')}`);
        return;
      }
      case '/status': {
        const all = await this.agent.contacts();
        const paused = all.filter(c => this.agent.isPaused(c));
        const media = this.agent.config.media;
        this.print(
          [
            `${purple('🐻')} ${bold(this.agent.config.name)} · model ${this.agent.llm.id}`,
            `   chats: ${all.length} · paused: ${paused.length}${paused.length ? ` (${paused.map(label).join(', ')})` : ''}`,
            `   photos: ${media.images ? 'on' : 'off'} · voice notes: ${!media.audio ? 'off' : this.agent.transcriber ? `on (${this.agent.transcriber.id})` : 'on, but no transcription service (set GROQ_API_KEY)'}`,
            `   rules: ${this.agent.config.rules.length}`
          ].join('\n')
        );
        return;
      }
      case '/quit':
      case '/exit':
      case '/sair':
        this.onQuit();
        return;
      default:
        this.print(`Unknown command ${cmd}. Type /help.`);
    }
  }
}
