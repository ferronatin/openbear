/** Address of a contact on a channel (for WhatsApp, the JID, e.g. `5511999999999@s.whatsapp.net`). */
export type ContactId = string;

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
}

export interface OptionItem {
  id: string;
  title: string;
  description?: string;
}

/** What the agent can send. Channels map these to their native formats. */
export type OutboundMessage =
  | { type: 'text'; text: string }
  | { type: 'buttons'; text: string; footer?: string; buttons: OptionItem[] }
  | {
      type: 'list';
      text: string;
      buttonText: string;
      title?: string;
      footer?: string;
      sections: { title: string; rows: OptionItem[] }[];
    };

export type InboundHandler = (message: InboundMessage) => Promise<void>;

/** A transport between OpenBear and a messaging network (WhatsApp via BerryProtocol, the terminal, ...). */
export interface Channel {
  readonly name: string;
  start(onMessage: InboundHandler): Promise<void>;
  send(to: ContactId, message: OutboundMessage): Promise<void>;
  setTyping?(to: ContactId, typing: boolean): Promise<void>;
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
