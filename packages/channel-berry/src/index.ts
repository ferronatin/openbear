import { mkdirSync } from 'node:fs';
import { BerryProtocol, type IncomingMessage } from 'berryprotocol';
import { pino } from 'pino';
import { outboundToText, type ActionButton, type Channel, type ChannelStatus, type ContactId, type InboundHandler, type InboundMessage, type Logger, type OutboundMessage } from '@openbear/core';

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
  /** Called on every connection change (QR shown, connected, reconnecting...). */
  onStatus?: (status: ChannelStatus) => void;
  /** Show BerryProtocol's own internal logs (JSON lines). Default false: only OpenBear's messages. */
  verbose?: boolean;
  /** Pass a pre-built client (tests, custom setups). */
  client?: BerryLike;
}

/** The subset of the BerryProtocol client OpenBear uses. */
export type BerryLike = Pick<
  BerryProtocol,
  | 'on'
  | 'connectWithQr'
  | 'connectWithPairingCode'
  | 'sendText'
  | 'sendButtons'
  | 'sendList'
  | 'sendCarousel'
  | 'sendImage'
  | 'sendLocation'
  | 'sendPresence'
  | 'disconnect'
>;

/** Raw WhatsApp message, as BerryProtocol's transport sees it (only what we need). */
type RawMessage = { key?: { id?: string | null }; message?: Record<string, unknown> | null };
const MEDIA_KEYS = ['imageMessage', 'audioMessage', 'videoMessage', 'documentMessage', 'stickerMessage', 'documentWithCaptionMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'ephemeralMessage'];

/**
 * BerryProtocol hands us normalized messages without the media keys needed to download files.
 * We keep the raw media messages (by id) from its socket and download them with its own downloader.
 */
class MediaTap {
  private readonly raw = new Map<string, RawMessage>();
  private readonly tapped = new WeakSet<object>();

  constructor(private readonly client: unknown) {}

  private get socket(): { sock?: { ev?: { on(e: string, f: (u: { messages?: RawMessage[] }) => void): void } }; downloadMedia?(m: RawMessage): Promise<Buffer> } | undefined {
    return (this.client as { socket?: never })?.socket;
  }

  /** Call on every (re)connection: each one creates a new transport socket. */
  attach() {
    const sock = this.socket?.sock;
    if (!sock?.ev || this.tapped.has(sock)) return;
    this.tapped.add(sock);
    sock.ev.on('messages.upsert', ({ messages }) => {
      for (const m of messages ?? []) {
        const id = m.key?.id;
        if (!id || !m.message || !MEDIA_KEYS.some(k => k in m.message!)) continue;
        this.raw.set(id, m);
        if (this.raw.size > 300) this.raw.delete(this.raw.keys().next().value as string);
      }
    });
  }

  /** Downloads a received photo or voice note. Waits briefly: the raw event may land just after the normalized one. */
  async download(id: string): Promise<Buffer> {
    const direct = (this.client as { downloadMedia?: (id: string) => Promise<Buffer> }).downloadMedia;
    if (typeof direct === 'function') return direct.call(this.client, id); // newer BerryProtocol versions
    for (let i = 0; i < 20 && !this.raw.has(id); i++) await new Promise(r => setTimeout(r, 50));
    const raw = this.raw.get(id);
    const socket = this.socket;
    if (!raw || !socket?.downloadMedia) throw new Error('Media not available to download.');
    const data = await socket.downloadMedia(raw);
    this.raw.delete(id);
    return data;
  }
}

const GROUP_SUFFIX = '@g.us';

/** OpenBear button → BerryProtocol button row. */
export function toButtonRow(b: ActionButton) {
  if (b.kind === 'url' && b.url) return { id: b.id, title: b.title, kind: 'cta_url' as const, url: b.url };
  if (b.kind === 'copy' && b.code) return { id: b.id, title: b.title, kind: 'copy_code' as const, code: b.code };
  return { id: b.id, title: b.title, kind: 'quick_reply' as const };
}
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
  let media: InboundMessage['media'];
  switch (m.type) {
    case 'text':
      text = m.text;
      break;
    case 'image':
    case 'document':
      text = m.media.caption ?? '';
      media = { kind: m.type, mimetype: m.media.mimetype, caption: m.media.caption, fileName: m.media.fileName };
      break;
    case 'audio':
      media = { kind: 'audio', mimetype: m.media.mimetype };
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
  if (text === '[unsupported message]' && !selectedId) return null;
  if (!text && !selectedId && !media) return null;
  return {
    id: m.id,
    from,
    text,
    selectedId,
    timestamp: Date.parse(m.timestamp) || Date.now(),
    isGroup: from.endsWith(GROUP_SUFFIX),
    ...(media ? { media } : {})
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
    const tap = new MediaTap(client);
    const status = (s: Omit<ChannelStatus, 'at'>) => this.opts.onStatus?.({ ...s, at: Date.now() });
    status({ state: 'connecting' });

    client.on('auth.qr', ({ value }) => {
      log?.info('Scan the QR code above with WhatsApp: Settings → Linked devices → Link a device.');
      this.opts.onQr?.(value);
      status({ state: 'qr', qr: value });
    });
    client.on('auth.pairing_code', ({ code }) => {
      log?.info(`Pairing code: ${code}. In WhatsApp: Linked devices → Link with phone number.`);
      this.opts.onPairingCode?.(code);
      status({ state: 'pairing_code', code });
    });
    client.on('connection.open', () => {
      tap.attach();
      log?.info('WhatsApp connected. 🐻');
      status({ state: 'open' });
    });
    client.on('connection.reconnecting', ({ attempt }) => {
      log?.warn(`WhatsApp reconnecting (attempt ${attempt})…`);
      status({ state: 'reconnecting', reason: `attempt ${attempt}` });
    });
    client.on('connection.close', ({ reason }) => {
      log?.warn(`WhatsApp disconnected${reason ? `: ${reason}` : ''}.`);
      status({ state: reason === 'logged_out' ? 'logged_out' : 'closed', reason });
    });
    client.on('auth.error', ({ error }) => log?.error(`WhatsApp auth error: ${error}`));
    client.on('message.received', m => {
      log?.debug(`WhatsApp delivered a ${m.type} message in chat ${chatOf(m) || '?'}.`);
      const inbound = toInbound(m);
      if (inbound?.media) inbound.media.load = () => tap.download(m.id);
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
    if (message.type === 'text') {
      await this.c.sendText(to, message.text);
      return;
    }
    try {
      await this.sendRich(to, message);
    } catch (error) {
      // Interactive messages are not available on every account/device: fall back to plain text.
      this.opts.logger?.warn(`WhatsApp refused a ${message.type} message (${error instanceof Error ? error.message : error}); sent it as text.`);
      await this.c.sendText(to, outboundToText(message));
    }
  }

  private async sendRich(to: ContactId, message: Exclude<OutboundMessage, { type: 'text' }>) {
    switch (message.type) {
      case 'buttons':
        await this.c.sendButtons(to, { text: message.text, footer: message.footer, buttons: message.buttons.map(toButtonRow) });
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
      case 'carousel': {
        if (!message.cards.every(c => c.imageUrl)) {
          // WhatsApp carousels need a photo on every card: show the cards as a list instead.
          await this.sendRich(to, {
            type: 'list',
            text: message.text,
            footer: message.footer,
            buttonText: 'Ver opções',
            sections: [{ title: 'Opções', rows: message.cards.map((c, i) => ({ id: c.buttons.find(b => !b.kind || b.kind === 'reply')?.id ?? `card_${i + 1}`, title: (c.title ?? c.body).slice(0, 24), description: c.body.slice(0, 72) })) }]
          });
          return;
        }
        await this.c.sendCarousel(to, {
          text: message.text,
          footer: message.footer,
          carouselCardType: 'image',
          cards: message.cards.map(c => ({
            title: c.title,
            body: c.body,
            footer: c.footer,
            image: { url: c.imageUrl! },
            buttons: c.buttons.map(toButtonRow)
          }))
        });
        return;
      }
      case 'image':
        await this.c.sendImage(to, { url: message.url, caption: message.caption });
        return;
      case 'location':
        await this.c.sendLocation(to, { latitude: message.latitude, longitude: message.longitude, name: message.name, address: message.address });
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
