import type { JsonSchema, ToolSpec } from '../llm/types.js';
import type { ContactState } from '../memory/index.js';
import type { ActionButton, CarouselCard, OptionItem, OutboundMessage } from '../types.js';

export interface ToolContext {
  contact: ContactState;
  /** Sends a message to the contact right away. */
  send(message: OutboundMessage): Promise<void>;
  /** Saves a durable fact about the contact. */
  remember(fact: string): void;
  /** Hands the chat to a human: the bot stays quiet for `minutes`. */
  pause(minutes?: number): void;
  /** Sends a text to every owner number from the config. */
  notifyOwners(text: string): Promise<void>;
}

export interface Tool<Args = Record<string, unknown>> extends ToolSpec {
  run(args: Args, ctx: ToolContext): Promise<string> | string;
}

/** Helper with typed arguments for writing your own tools. */
export function defineTool<Args = Record<string, unknown>>(tool: {
  name: string;
  description: string;
  parameters: JsonSchema;
  run(args: Args, ctx: ToolContext): Promise<string> | string;
}): Tool {
  return tool as unknown as Tool;
}

export const sendOptionsTool = defineTool<{ text: string; options: (OptionItem & { section?: string })[]; buttonText?: string; footer?: string }>({
  name: 'send_options',
  description:
    'Show the customer tappable choices on WhatsApp (buttons for up to 3 choices, a list for more). Use it for time slots, products, menu items or yes/no questions. After calling it, do not repeat the options in your text reply.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Short message shown above the choices.' },
      options: {
        type: 'array',
        minItems: 1,
        maxItems: 10,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Stable id returned when the customer picks it.' },
            title: { type: 'string', description: 'Label, up to 24 characters.' },
            description: { type: 'string', description: 'Optional detail (lists only).' },
            section: { type: 'string', description: 'Optional group name for lists, e.g. "Drinks". Options with the same section are shown together.' }
          },
          required: ['id', 'title']
        }
      },
      buttonText: { type: 'string', description: 'Label of the button that opens a list, e.g. "See times".' },
      footer: { type: 'string', description: 'Optional small text under the message.' }
    },
    required: ['text', 'options']
  },
  async run(args, ctx) {
    const options = (Array.isArray(args.options) ? args.options : [])
      .filter(o => o && o.id && o.title)
      .slice(0, 10)
      .map(o => ({
        id: String(o.id),
        title: String(o.title).slice(0, 24),
        description: o.description ? String(o.description).slice(0, 72) : undefined,
        section: o.section ? String(o.section).slice(0, 24) : undefined
      }));
    if (!options.length) return 'No valid options were given. Ask the question in plain text instead.';
    const text = String(args.text ?? '').trim() || 'Choose an option:';
    const footer = args.footer ? String(args.footer).slice(0, 60) : undefined;
    const grouped = options.some(o => o.section);
    if (options.length <= 3 && !grouped) {
      await ctx.send({ type: 'buttons', text, footer, buttons: options.map(({ id, title }) => ({ id, title, kind: 'reply' as const })) });
    } else {
      const sections: { title: string; rows: OptionItem[] }[] = [];
      for (const { section, ...row } of options) {
        const title = section ?? 'Options';
        const found = sections.find(s => s.title === title);
        if (found) found.rows.push(row);
        else sections.push({ title, rows: [row] });
      }
      await ctx.send({ type: 'list', text, footer, buttonText: String(args.buttonText ?? 'Options').slice(0, 20), sections });
    }
    return `Sent ${options.length} options to the customer. Wait for their choice; do not list the options again.`;
  }
});

export const rememberTool = defineTool<{ fact: string }>({
  name: 'remember',
  description:
    'Save a durable fact about this customer for future conversations (their name, preferences, address, past orders). Do not save temporary details or anything sensitive like card numbers.',
  parameters: {
    type: 'object',
    properties: { fact: { type: 'string', description: 'One short fact, e.g. "Prefers appointments after 6pm".' } },
    required: ['fact']
  },
  run(args, ctx) {
    const fact = String(args.fact ?? '').trim();
    if (!fact) return 'Nothing to remember.';
    ctx.remember(fact);
    return 'Saved.';
  }
});

export const handoffTool = defineTool<{ reason: string }>({
  name: 'handoff_to_human',
  description:
    'Pass the conversation to a human on the team. Use it when the customer asks for a person, is upset, or needs something you cannot do (refunds, complaints, exceptions to the rules).',
  parameters: {
    type: 'object',
    properties: { reason: { type: 'string', description: 'One sentence for the team explaining what the customer needs.' } },
    required: ['reason']
  },
  async run(args, ctx) {
    ctx.pause();
    const who = ctx.contact.name ? `${ctx.contact.name} (${ctx.contact.id})` : ctx.contact.id;
    await ctx.notifyOwners(`🐻 OpenBear: ${who} needs a human.\nReason: ${String(args.reason ?? 'not given')}`);
    return 'The team was notified and the bot is paused for this chat. Tell the customer, briefly and warmly, that a person will reply soon.';
  }
});

const isHttpUrl = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\/\S+$/i.test(u.trim());
const clip = (s: unknown, n: number) => String(s ?? '').trim().slice(0, n);

/** Validates buttons coming from the model; drops the broken ones. */
function cleanButtons(raw: unknown, max: number): ActionButton[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: ActionButton[] = [];
  for (const [i, b] of list.entries()) {
    if (!b || typeof b !== 'object') continue;
    const o = b as Record<string, unknown>;
    const title = clip(o.title, 20);
    if (!title) continue;
    const kind = o.kind === 'url' || o.kind === 'copy' ? o.kind : 'reply';
    if (kind === 'url' && !isHttpUrl(o.url)) continue;
    if (kind === 'copy' && !clip(o.code, 500)) continue;
    out.push({
      id: clip(o.id, 64) || `btn_${i + 1}`,
      title,
      kind,
      ...(kind === 'url' ? { url: String(o.url).trim() } : {}),
      ...(kind === 'copy' ? { code: clip(o.code, 500) } : {})
    });
    if (out.length >= max) break;
  }
  return out;
}

const buttonSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Stable id returned when the customer taps a reply button.' },
    title: { type: 'string', description: 'Label, up to 20 characters.' },
    kind: { type: 'string', enum: ['reply', 'url', 'copy'], description: 'reply (default): customer answers with it. url: opens `url`. copy: copies `code`.' },
    url: { type: 'string', description: 'For kind "url": https link.' },
    code: { type: 'string', description: 'For kind "copy": text to copy.' }
  },
  required: ['title']
};

export const sendLinkButtonsTool = defineTool<{ text: string; buttons: { title: string; url: string }[]; footer?: string }>({
  name: 'send_link_buttons',
  description:
    'Send a message with up to 3 buttons that open web links (payment page, online menu, booking page, Instagram). Only use URLs from the business information.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Message shown above the buttons.' },
      buttons: {
        type: 'array',
        minItems: 1,
        maxItems: 3,
        items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' } }, required: ['title', 'url'] }
      },
      footer: { type: 'string' }
    },
    required: ['text', 'buttons']
  },
  async run(args, ctx) {
    const buttons = cleanButtons((args.buttons ?? []).map((b, i) => ({ ...b, id: `link_${i + 1}`, kind: 'url' })), 3);
    if (!buttons.length) return 'No valid https links were given. Send the link in plain text instead.';
    await ctx.send({ type: 'buttons', text: clip(args.text, 1000) || 'Links:', footer: args.footer ? clip(args.footer, 60) : undefined, buttons });
    return `Sent ${buttons.length} link button(s).`;
  }
});

export const sendCopyCodeTool = defineTool<{ text: string; code: string; buttonTitle?: string }>({
  name: 'send_copy_code',
  description:
    'Send a code with a "copy" button, so the customer copies it with one tap: Pix "copia e cola", Pix key, coupon, tracking number, booking code. Only send codes from the business information or from a tool result.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Message shown above the button, e.g. "Here is the Pix to pay R$ 45,00".' },
      code: { type: 'string', description: 'Exact text to copy.' },
      buttonTitle: { type: 'string', description: 'Button label, default "Copy code".' }
    },
    required: ['text', 'code']
  },
  async run(args, ctx) {
    const code = clip(args.code, 500);
    if (!code) return 'No code was given.';
    await ctx.send({ type: 'buttons', text: clip(args.text, 1000) || code, buttons: [{ id: 'copy_code', title: clip(args.buttonTitle, 20) || 'Copy code', kind: 'copy', code }] });
    return 'Sent the code with a copy button.';
  }
});

export const sendCarouselTool = defineTool<{ text: string; cards: (Omit<CarouselCard, 'buttons'> & { buttons?: unknown[] })[] }>({
  name: 'send_carousel',
  description:
    'Show 2 to 10 products or services as swipeable cards, each with a photo, title, description and buttons (reply, link or copy). Use public image URLs from the business information. Good for catalogs, menus and plans.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Message shown above the cards.' },
      cards: {
        type: 'array',
        minItems: 1,
        maxItems: 10,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            body: { type: 'string', description: 'Short description with the price.' },
            footer: { type: 'string' },
            imageUrl: { type: 'string', description: 'https URL of the photo.' },
            buttons: { type: 'array', maxItems: 2, items: buttonSchema }
          },
          required: ['body']
        }
      }
    },
    required: ['text', 'cards']
  },
  async run(args, ctx) {
    const cards: CarouselCard[] = (Array.isArray(args.cards) ? args.cards : [])
      .filter(c => c && clip(c.body, 1024))
      .slice(0, 10)
      .map((c, i) => {
        const buttons = cleanButtons(c.buttons, 2);
        return {
          title: c.title ? clip(c.title, 60) : undefined,
          body: clip(c.body, 1024),
          footer: c.footer ? clip(c.footer, 60) : undefined,
          imageUrl: isHttpUrl(c.imageUrl) ? c.imageUrl.trim() : undefined,
          buttons: buttons.length ? buttons : [{ id: `card_${i + 1}`, title: clip(c.title, 20) || `Option ${i + 1}`, kind: 'reply' }]
        };
      });
    if (!cards.length) return 'No valid cards were given. Describe the options in text or use send_options.';
    await ctx.send({ type: 'carousel', text: clip(args.text, 1000) || 'Take a look:', cards });
    return `Sent a carousel with ${cards.length} card(s). Wait for the customer's choice.`;
  }
});

export const sendImageTool = defineTool<{ url: string; caption?: string }>({
  name: 'send_image',
  description: 'Send one picture from a public https URL (a product photo, the menu, a price table). Only use image URLs from the business information.',
  parameters: {
    type: 'object',
    properties: { url: { type: 'string' }, caption: { type: 'string' } },
    required: ['url']
  },
  async run(args, ctx) {
    if (!isHttpUrl(args.url)) return 'That is not a valid https image URL.';
    await ctx.send({ type: 'image', url: args.url.trim(), caption: args.caption ? clip(args.caption, 1000) : undefined });
    return 'Image sent.';
  }
});

export const sendLocationTool = defineTool<{ latitude: number; longitude: number; name?: string; address?: string }>({
  name: 'send_location',
  description: 'Send the business location as a WhatsApp map pin. Only use coordinates from the business information.',
  parameters: {
    type: 'object',
    properties: {
      latitude: { type: 'number' },
      longitude: { type: 'number' },
      name: { type: 'string' },
      address: { type: 'string' }
    },
    required: ['latitude', 'longitude']
  },
  async run(args, ctx) {
    const lat = Number(args.latitude);
    const lng = Number(args.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return 'Invalid coordinates.';
    await ctx.send({ type: 'location', latitude: lat, longitude: lng, name: args.name ? clip(args.name, 100) : undefined, address: args.address ? clip(args.address, 200) : undefined });
    return 'Location sent.';
  }
});

export const builtinTools: Tool[] = [
  sendOptionsTool,
  sendLinkButtonsTool,
  sendCopyCodeTool,
  sendCarouselTool,
  sendImageTool,
  sendLocationTool,
  rememberTool,
  handoffTool
];
