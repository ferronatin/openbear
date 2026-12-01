import type { JsonSchema, ToolSpec } from '../llm/types.js';
import type { ContactState } from '../memory/index.js';
import type { OptionItem, OutboundMessage } from '../types.js';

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

export const sendOptionsTool = defineTool<{ text: string; options: OptionItem[]; buttonText?: string }>({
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
            description: { type: 'string', description: 'Optional detail (lists only).' }
          },
          required: ['id', 'title']
        }
      },
      buttonText: { type: 'string', description: 'Label of the button that opens a list, e.g. "See times".' }
    },
    required: ['text', 'options']
  },
  async run(args, ctx) {
    const options = (Array.isArray(args.options) ? args.options : [])
      .filter(o => o && o.id && o.title)
      .slice(0, 10)
      .map(o => ({ id: String(o.id), title: String(o.title).slice(0, 24), description: o.description ? String(o.description).slice(0, 72) : undefined }));
    if (!options.length) return 'No valid options were given. Ask the question in plain text instead.';
    const text = String(args.text ?? '').trim() || 'Choose an option:';
    if (options.length <= 3) {
      await ctx.send({ type: 'buttons', text, buttons: options.map(({ id, title }) => ({ id, title })) });
    } else {
      await ctx.send({ type: 'list', text, buttonText: String(args.buttonText ?? 'Options').slice(0, 20), sections: [{ title: 'Options', rows: options }] });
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

export const builtinTools: Tool[] = [sendOptionsTool, rememberTool, handoffTool];
