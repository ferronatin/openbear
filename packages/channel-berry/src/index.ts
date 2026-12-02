import { mkdirSync } from 'node:fs';
import { BerryProtocol, type IncomingMessage } from 'berryprotocol';
import { pino } from 'pino';
import type { Channel, ContactId, InboundHandler, InboundMessage, Logger, OutboundMessage } from '@openbear/core';

export interface BerryChannelOptions {
  sessionId?: string;
  /** Folder for the WhatsApp session files. Default `.openbear/whatsapp`. */
  dataDir?: string;
  /** `qr` prints a QR code in the terminal; `pairing_code` prints a code to type in WhatsApp. */
  authMethod?: 'qr' | 'pairing_code';
  /** The bot's own number, digits only. Required for `pairing_code`. */
  phoneNumber?: string;
  /** Called with the raw QR string, e.g. to show it in a web page. The terminal QR is printed anyway. */
  onQr?: (qr: string) => void;
  onPairingCode?: (code: string) => void;
  logger?: Logger;
  /** Show BerryProtocol's own internal logs (JSON lines). Default false: only OpenBear's messages. */
  verbose?: boolean;
  /** Pass a pre-built client (tests, custom setups). */
  client?: BerryLike;
}

/** The subset of the BerryProtocol client OpenBear uses. */
export type BerryLike = Pick<
  BerryProtocol,
  'on' | 'connectWithQr' | 'connectWithPairingCode' | 'sendText' | 'sendButtons' | 'sendList' | 'sendPresence' | 'disconnect'
>;

const GROUP_SUFFIX = '@g.us';
const IGNORED = new Set(['status@broadcast']);

/**
 * The chat to answer in. WhatsApp now addresses many 1:1 chats by LID (`…@lid`) and leaves the
 * sender field empty (`""`), so empty strings must fall through, not only null/undefined.
 */
export function chatOf(m: Pick<IncomingMessage, 'remoteJid' | 'chatId' | 'from'>): string {
  return m.remoteJid || m.chatId || m.from || '';
}

/** Turns a BerryProtocol message into an OpenBear message, or null when it should be ignored. */
export function toInbound(m: IncomingMessage): InboundMessage | null {
  const from = chatOf(m);
  if (!from || IGNORED.has(from)) return null;
  const selectedId = m.selectedButtonId ?? m.buttonId ?? undefined;
  let text = '';
  switch (m.type) {
    case 'text':
      text = m.text;
      break;
    case 'image':
    case 'document':
      text = m.media.caption ?? '';
      if (!text) text = m.type === 'image' ? '[sent an image]' : `[sent a document${m.media.fileName ? `: ${m.media.fileName}` : ''}]`;
      break;
    case 'audio':
      text = '[sent a voice message]';
      break;
    case 'location':
      text = `[shared a location${m.location.name ? `: ${m.location.name}` : ''}]`;
      break;
    case 'contact':
      text = '[shared a contact]';
      break;
    case 'reaction':
      return null;
    default:
      text = '';
  }
  if (!text && !selectedId) return null;
  return {
    id: m.id,
    from,
    text,
    selectedId,
    timestamp: Date.parse(m.timestamp) || Date.now(),
    isGroup: from.endsWith(GROUP_SUFFIX)
  };
}

/** WhatsApp for OpenBear through BerryProtocol (QR code or pairing code, unofficial connection). */
export class BerryChannel implements Channel {
  readonly name = 'whatsapp (BerryProtocol)';
  private client?: BerryLike;

  constructor(private readonly opts: BerryChannelOptions = {}) {
    if (opts.authMethod === 'pairing_code' && !opts.phoneNumber) {
      throw new Error('BerryChannel: phoneNumber is required for pairing_code.');
    }
  }

  addressFor(digits: string): ContactId {
    return `${digits}@s.whatsapp.net`;
  }

  async start(onMessage: InboundHandler): Promise<void> {
    const dir = this.opts.dataDir ?? '.openbear/whatsapp';
    const log = this.opts.logger;
    // BerryProtocol opens its database without creating the folder first.
    if (!this.opts.client) mkdirSync(`${dir}/auth`, { recursive: true });
    const client: BerryLike =
      this.opts.client ??
      new BerryProtocol({
        sessionId: this.opts.sessionId ?? 'openbear',
        authFolder: `${dir}/auth`,
        databasePath: `${dir}/berry.db`,
        printQrInTerminal: this.opts.authMethod !== 'pairing_code',
        logger: pino({ level: this.opts.verbose ? 'debug' : 'silent' }),
        qrSmall: true
      });
    this.client = client;

    client.on('auth.qr', ({ value }) => {
      log?.info('Scan the QR code above with WhatsApp: Settings → Linked devices → Link a device.');
      this.opts.onQr?.(value);
    });
    client.on('auth.pairing_code', ({ code }) => {
      log?.info(`Pairing code: ${code}. In WhatsApp: Linked devices → Link with phone number.`);
      this.opts.onPairingCode?.(code);
    });
    client.on('connection.open', () => log?.info('WhatsApp connected. 🐻'));
    client.on('connection.reconnecting', ({ attempt }) => log?.warn(`WhatsApp reconnecting (attempt ${attempt})…`));
    client.on('connection.close', ({ reason }) => log?.warn(`WhatsApp disconnected${reason ? `: ${reason}` : ''}.`));
    client.on('auth.error', ({ error }) => log?.error(`WhatsApp auth error: ${error}`));
    client.on('message.received', m => {
      log?.debug(`WhatsApp delivered a ${m.type} message in chat ${chatOf(m) || '?'}.`);
      const inbound = toInbound(m);
      if (inbound) void onMessage(inbound);
      else log?.debug(`Ignored a ${m.type} message in chat ${chatOf(m) || '?'}.`);
    });

    if (this.opts.authMethod === 'pairing_code') {
      await client.connectWithPairingCode(this.opts.phoneNumber!.replace(/\D/g, ''), undefined, { waitForConnection: true });
    } else {
      await client.connectWithQr({ waitForConnection: true });
    }
  }

  private get c(): BerryLike {
    if (!this.client) throw new Error('BerryChannel is not started.');
    return this.client;
  }

  async send(to: ContactId, message: OutboundMessage): Promise<void> {
    switch (message.type) {
      case 'text':
        await this.c.sendText(to, message.text);
        return;
      case 'buttons':
        await this.c.sendButtons(to, {
          text: message.text,
          footer: message.footer,
          buttons: message.buttons.map(b => ({ id: b.id, title: b.title, kind: 'reply' as const }))
        });
        return;
      case 'list':
        await this.c.sendList(to, {
          title: message.title,
          text: message.text,
          footer: message.footer,
          buttonText: message.buttonText,
          sections: message.sections.map(s => ({ title: s.title, rows: s.rows.map(r => ({ id: r.id, title: r.title, description: r.description })) }))
        });
        return;
    }
  }

  async setTyping(to: ContactId, typing: boolean): Promise<void> {
    await this.c.sendPresence(typing ? 'composing' : 'paused', to);
  }

  async stop(): Promise<void> {
    await this.client?.disconnect();
  }
}
