/** Address of a contact on a channel (for WhatsApp, the JID, e.g. `5511999999999@s.whatsapp.net`). */
export type ContactId = string;

/** A photo, voice note or file that came with an inbound message. */
export interface InboundMedia {
  kind: 'image' | 'audio' | 'video' | 'document' | 'sticker';
  mimetype?: string;
  caption?: string;
  fileName?: string;
  /** Downloads the file. Only called when the agent actually needs it (images on, audio on). */
  load?: () => Promise<Buffer>;
}

/** A message a contact sent to the agent, already normalized by the channel. */
export interface InboundMessage {
  id: string;
  from: ContactId;
  /** Display name the channel knows for the contact, if any. */
  name?: string;
  /** Plain text of the message. For a button or list reply, the option's title or id. */
  text: string;
  /** Id of the button or list row the contact picked, if the message is a reply to options. */
  selectedId?: string;
  timestamp: number;
  isGroup?: boolean;
  media?: InboundMedia;
}

export interface OptionItem {
  id: string;
  title: string;
  description?: string;
}

/**
 * A button. `reply` (default) sends its title back as the customer's answer,
 * `url` opens a link, `copy` copies `code` (Pix "copia e cola", coupons, tracking codes).
 */
export interface ActionButton {
  id: string;
  title: string;
  kind?: 'reply' | 'url' | 'copy';
  url?: string;
  code?: string;
}

export interface CarouselCard {
  title?: string;
  body: string;
  footer?: string;
  /** Public https URL of the card's picture. */
  imageUrl?: string;
  buttons: ActionButton[];
}

/** What the agent can send. Channels map these to their native formats. */
export type OutboundMessage =
  | { type: 'text'; text: string }
  | { type: 'buttons'; text: string; footer?: string; buttons: ActionButton[] }
  | {
      type: 'list';
      text: string;
      buttonText: string;
      title?: string;
      footer?: string;
      sections: { title: string; rows: OptionItem[] }[];
    }
  | { type: 'carousel'; text: string; footer?: string; cards: CarouselCard[] }
  | { type: 'image'; url: string; caption?: string }
  /** `voice`: show it as a voice note (WhatsApp wants OGG/Opus for those). */
  | { type: 'audio'; url: string; voice?: boolean; mimetype?: string }
  | { type: 'video'; url: string; caption?: string; mimetype?: string }
  | { type: 'document'; url: string; fileName?: string; caption?: string; mimetype?: string }
  | { type: 'location'; latitude: number; longitude: number; name?: string; address?: string };

/** Plain-text version of any outbound message, for channels (or fallbacks) that can't show it natively. */
export function outboundToText(m: OutboundMessage): string {
  const btn = (b: ActionButton, i: number) =>
    b.kind === 'url' && b.url ? `${b.title}: ${b.url}` : b.kind === 'copy' && b.code ? `${b.title}: ${b.code}` : `*${i + 1}.* ${b.title}`;
  switch (m.type) {
    case 'text':
      return m.text;
    case 'buttons':
      return [m.text, '', ...m.buttons.map(btn), ...(m.footer ? ['', `_${m.footer}_`] : [])].join('\n');
    case 'list': {
      let n = 0;
      const rows = m.sections.flatMap(s => [
        ...(m.sections.length > 1 ? [`*${s.title}*`] : []),
        ...s.rows.map(r => `*${++n}.* ${r.title}${r.description ? ` — ${r.description}` : ''}`)
      ]);
      return [m.text, '', ...rows, ...(m.footer ? ['', `_${m.footer}_`] : [])].join('\n');
    }
    case 'carousel': {
      let n = 0;
      const cardText = (c: CarouselCard) =>
        [
          c.title ? `*${c.title}*` : '',
          c.body,
          c.imageUrl ?? '',
          ...c.buttons.map(b => (b.kind === 'url' || b.kind === 'copy' ? btn(b, 0) : `*${++n}.* ${b.title}${c.title && b.title !== c.title ? ` (${c.title})` : ''}`))
        ]
          .filter(Boolean)
          .join('\n');
      return [m.text, ...m.cards.map(cardText)].join('\n\n');
    }
    case 'image':
    case 'video':
      return [m.caption, m.url].filter(Boolean).join('\n');
    case 'audio':
      return `🎧 ${m.url}`;
    case 'document':
      return [`📎 ${m.fileName ?? 'arquivo'}`, m.caption, m.url].filter(Boolean).join('\n');
    case 'location':
      return [m.name && `📍 *${m.name}*`, m.address, `https://maps.google.com/?q=${m.latitude},${m.longitude}`].filter(Boolean).join('\n');
  }
}

/** Options the customer can answer by number when a message is shown as text. */
export function numberedOptions(m: OutboundMessage): OptionItem[] {
  if (m.type === 'buttons') return m.buttons.filter(b => !b.kind || b.kind === 'reply');
  if (m.type === 'list') return m.sections.flatMap(s => s.rows);
  if (m.type === 'carousel') return m.cards.flatMap(c => c.buttons.filter(b => !b.kind || b.kind === 'reply').map(b => ({ id: b.id, title: c.title && b.title !== c.title ? `${b.title} (${c.title})` : b.title })));
  return [];
}

export type InboundHandler = (message: InboundMessage) => Promise<void>;

/** Connection state a channel reports, e.g. to show a QR code in a web panel. */
export interface ChannelStatus {
  state: 'connecting' | 'qr' | 'pairing_code' | 'open' | 'reconnecting' | 'closed' | 'logged_out';
  /** Raw QR string while `state` is `qr`. */
  qr?: string;
  /** Pairing code while `state` is `pairing_code`. */
  code?: string;
  reason?: string;
  at: number;
}

/** A transport between OpenBear and a messaging network (WhatsApp via BerryProtocol, the terminal, ...). */
export interface Channel {
  readonly name: string;
  start(onMessage: InboundHandler): Promise<void>;
  send(to: ContactId, message: OutboundMessage): Promise<void>;
  setTyping?(to: ContactId, typing: boolean): Promise<void>;
  /** The connected account's own id (e.g. its phone number), once connected. */
  selfId?(): string | undefined;
  /** URL of the contact's WhatsApp profile photo, when the channel can see it. */
  avatar?(id: ContactId): Promise<string | undefined>;
  /** Address for a phone number (digits only), used to reach owners. */
  addressFor?(phoneDigits: string): ContactId;
  stop(): Promise<void>;
}

export interface Logger {
  debug(msg: string, data?: unknown): void;
  info(msg: string, data?: unknown): void;
  warn(msg: string, data?: unknown): void;
  error(msg: string, data?: unknown): void;
}

export const consoleLogger = (level: 'debug' | 'info' | 'warn' | 'error' = 'info'): Logger => {
  const order = ['debug', 'info', 'warn', 'error'];
  const min = order.indexOf(level);
  const log = (l: string) => (msg: string, data?: unknown) => {
    if (order.indexOf(l) < min) return;
    const line = `[openbear] ${l.toUpperCase()} ${msg}`;
    if (data === undefined) console.error(line);
    else console.error(line, data);
  };
  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
};

export const silentLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };
