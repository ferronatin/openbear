import { EventEmitter } from 'node:events';
import { digitsOnly, resolveConfig, type OpenBearConfig, type ResolvedConfig } from './config.js';
import type { ChatMessage, LLM, ToolCall } from './llm/types.js';
import type { ContactState, MemoryStore } from './memory/index.js';
import { mimeFromImage, type Transcriber } from './media.js';
import { buildSystemPrompt, rulesReminder } from './prompt.js';
import { builtinTools, type Tool, type ToolContext } from './tools/index.js';
import { consoleLogger, outboundToText, type Channel, type ContactId, type InboundMessage, type Logger, type OutboundMessage } from './types.js';

export interface AgentEvents {
  'message.in': [{ contact: ContactState; message: InboundMessage }];
  'message.out': [{ contact: ContactState; message: OutboundMessage }];
  handoff: [{ contact: ContactState; reason: string }];
  'tool.call': [{ contact: ContactState; call: ToolCall; result: string }];
  'agent.error': [{ contact?: ContactState; error: unknown }];
}

export interface AgentOptions {
  config: OpenBearConfig;
  llm: LLM;
  store: MemoryStore;
  channel: Channel;
  logger?: Logger;
  /** Speech-to-text for voice notes. Without it, the model is told a voice note it can't hear arrived. */
  transcriber?: Transcriber;
  /** Override the clock (tests). */
  now?: () => number;
}

const HELP = [
  '🐻 OpenBear commands',
  '/pause <number> [minutes] — bot stays quiet in that chat',
  '/resume <number> — bot answers again',
  '/status — paused chats',
  '/help — this list'
].join('\n');

export class Agent extends EventEmitter<AgentEvents> {
  readonly config: ResolvedConfig;
  readonly llm: LLM;
  readonly store: MemoryStore;
  readonly channel: Channel;
  readonly logger: Logger;
  readonly transcriber?: Transcriber;
  private readonly tools = new Map<string, Tool>();
  private readonly queues = new Map<ContactId, Promise<void>>();
  private readonly now: () => number;
  private started = false;
  /** When false the bot answers nobody (messages are still stored), e.g. "bot off" in a panel. */
  enabled = true;

  constructor(opts: AgentOptions) {
    super();
    this.config = resolveConfig(opts.config);
    this.llm = opts.llm;
    this.store = opts.store;
    this.channel = opts.channel;
    this.logger = opts.logger ?? consoleLogger();
    this.transcriber = opts.transcriber;
    this.now = opts.now ?? Date.now;
    const disabled = new Set(this.config.disableTools ?? []);
    for (const t of builtinTools) if (!disabled.has(t.name)) this.addTool(t);
    for (const t of this.config.tools ?? []) this.addTool(t);
  }

  addTool(tool: Tool) {
    this.tools.set(tool.name, tool);
    return this;
  }

  /** Removes a tool (e.g. an integration switched off in a panel). */
  removeTool(name: string) {
    this.tools.delete(name);
    return this;
  }

  listTools(): Tool[] {
    return [...this.tools.values()];
  }

  async start() {
    if (this.started) return;
    this.started = true;
    for (const p of this.config.plugins ?? []) {
      await p.setup(this);
      this.logger.info(`Plugin loaded: ${p.name}`);
    }
    await this.channel.start(msg => this.handle(msg));
    this.logger.info(`${this.config.name} is listening on ${this.channel.name} (model ${this.llm.id}).`);
  }

  async stop() {
    await this.channel.stop();
    await Promise.allSettled(this.queues.values());
    this.started = false;
  }

  /** Handles one inbound message. Messages from the same contact are processed in order. */
  handle(message: InboundMessage): Promise<void> {
    const prev = this.queues.get(message.from) ?? Promise.resolve();
    const next = prev
      .then(() => this.process(message))
      .catch(error => {
        this.logger.error('Failed to handle message', error);
        this.emit('agent.error', { error });
      })
      .finally(() => {
        if (this.queues.get(message.from) === next) this.queues.delete(message.from);
      });
    this.queues.set(message.from, next);
    return next;
  }

  /** Pauses the bot for a contact (a human takes over). */
  async pause(id: ContactId, minutes = this.config.handoff.pauseMinutes) {
    const c = await this.store.get(id);
    c.pausedUntil = this.now() + minutes * 60_000;
    await this.store.save(c);
  }

  async resume(id: ContactId) {
    const c = await this.store.get(id);
    delete c.pausedUntil;
    await this.store.save(c);
  }

  /** Sends a message typed by a person on the team (e.g. from the terminal) and keeps it in the history. */
  async sendManual(id: ContactId, text: string) {
    const contact = await this.store.get(id);
    await this.send(contact, { type: 'text', text });
    this.pushHistory(contact, { role: 'assistant', content: text, by: 'human' });
    await this.persist(contact);
  }

  /** Changes the config while running (e.g. knowledge or rules edited in a panel). Applies from the next message. */
  updateConfig(patch: Partial<OpenBearConfig>) {
    const { owners, rules, media, handoff, memory, ...rest } = patch;
    const next = resolveConfig({
      ...this.config,
      ...rest,
      owners: owners ?? this.config.owners,
      rules: rules ?? this.config.rules,
      media: { ...this.config.media, maxMB: this.config.media.maxBytes / 1024 / 1024, ...media },
      handoff: { ...this.config.handoff, ...handoff },
      memory: { ...this.config.memory, ...memory }
    });
    (this as { config: ResolvedConfig }).config = next;
    return next;
  }

  /** Every known contact, most recent conversation first. */
  async contacts(): Promise<ContactState[]> {
    return (await this.store.list()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  isPaused(c: ContactState) {
    return !!c.pausedUntil && c.pausedUntil > this.now();
  }

  async notifyOwners(text: string) {
    for (const owner of this.config.owners) {
      const to = await this.addressForDigits(owner);
      try {
        await this.channel.send(to, { type: 'text', text });
      } catch (error) {
        this.logger.warn(`Could not notify owner ${owner}`, error);
      }
    }
  }

  private async addressForDigits(digits: string): Promise<ContactId> {
    const known = (await this.store.list()).find(c => digitsOnly(c.id.split('@')[0]) === digits);
    if (known) return known.id;
    return this.channel.addressFor ? this.channel.addressFor(digits) : digits;
  }

  private isOwner(id: ContactId) {
    return this.config.owners.includes(digitsOnly(id.split('@')[0]));
  }

  private async send(contact: ContactState, message: OutboundMessage) {
    await this.channel.send(contact.id, message);
    this.emit('message.out', { contact, message });
  }

  /** Turns a photo or voice note into what the model gets: a text note and, for photos, the image. */
  private async readMedia(message: InboundMessage): Promise<{ note?: string; images?: ChatMessage['images'] }> {
    const media = message.media;
    if (!media) return {};
    const tooBig = (b: Buffer) => b.length > this.config.media.maxBytes;
    if (media.kind === 'audio') {
      if (!this.config.media.audio) return { note: '[The customer sent a voice message. Voice messages are turned off for this business: you cannot hear it.]' };
      if (!this.transcriber || !media.load) return { note: '[The customer sent a voice message, but voice transcription is not set up, so you cannot hear it. Ask them to type.]' };
      try {
        const audio = await media.load();
        if (tooBig(audio)) return { note: '[The customer sent a voice message that is too long to transcribe. Ask them to summarise it in text.]' };
        const transcript = await this.transcriber.transcribe(audio, media.mimetype);
        this.logger.debug(`Transcribed a voice note from ${message.from}: ${transcript}`);
        return { note: transcript ? `[Voice message, transcribed]: ${transcript}` : '[The customer sent a voice message with no speech in it.]' };
      } catch (error) {
        this.logger.warn(`Could not transcribe a voice note from ${message.from}`, error);
        return { note: '[The customer sent a voice message that could not be transcribed. Ask them to type.]' };
      }
    }
    if (media.kind === 'image' || media.kind === 'sticker') {
      const what = media.kind === 'sticker' ? 'a sticker' : 'a photo';
      if (!this.config.media.images) return { note: `[The customer sent ${what}. Image reading is turned off for this business: do not guess what it shows.]` };
      if (!media.load) return { note: `[The customer sent ${what} that could not be opened.]` };
      try {
        const data = await media.load();
        if (tooBig(data)) return { note: `[The customer sent ${what} that is too large to open.]` };
        return { note: media.kind === 'sticker' ? '[sticker]' : undefined, images: [{ mimetype: mimeFromImage(media.mimetype), data: data.toString('base64') }] };
      } catch (error) {
        this.logger.warn(`Could not download a photo from ${message.from}`, error);
        return { note: `[The customer sent ${what} that could not be downloaded.]` };
      }
    }
    if (media.kind === 'video') return { note: '[The customer sent a video. You cannot watch videos.]' };
    return { note: `[The customer sent a file${media.fileName ? `: ${media.fileName}` : ''}. You cannot open files.]` };
  }

  private async process(message: InboundMessage) {
    if (message.isGroup && !this.config.whatsapp?.allowGroups) return;
    const text = (message.text ?? '').trim();
    if (!text && !message.selectedId && !message.media) return;

    if (this.config.ownerCommandsOnWhatsApp && this.isOwner(message.from) && text.startsWith('/')) {
      await this.ownerCommand(message.from, text);
      return;
    }

    const contact = await this.store.get(message.from);
    if (message.name && message.name !== contact.name) contact.name = message.name;
    let userText = message.selectedId && !text ? `[picked option: ${message.selectedId}]` : message.selectedId ? `${text} [option id: ${message.selectedId}]` : text;
    // Paused chats keep a note of the media without downloading it.
    const media = this.isPaused(contact) || !this.enabled ? { note: message.media ? `[sent ${message.media.kind}]` : undefined } : await this.readMedia(message);
    if (media.note) userText = userText ? `${userText}\n${media.note}` : media.note;
    if (!userText && media.images?.length) userText = '[The customer sent a photo.]';
    this.emit('message.in', { contact, message });

    // A human is handling this chat (or the bot is off): keep the message for context, stay quiet.
    if (this.isPaused(contact) || !this.enabled) {
      this.pushHistory(contact, { role: 'user', content: userText });
      await this.persist(contact);
      return;
    }
    if (contact.pausedUntil) delete contact.pausedUntil;

    // Keyword handoff, no model call.
    const lower = text.toLowerCase();
    const keyword = this.config.handoff.keywords.find(k => lower.includes(k));
    if (keyword) {
      this.pushHistory(contact, { role: 'user', content: userText });
      contact.pausedUntil = this.now() + this.config.handoff.pauseMinutes * 60_000;
      await this.send(contact, { type: 'text', text: this.config.handoff.message });
      this.pushHistory(contact, { role: 'assistant', content: this.config.handoff.message });
      await this.persist(contact);
      this.emit('handoff', { contact, reason: `Customer said "${keyword}"` });
      await this.notifyOwners(`🐻 OpenBear: ${contact.name ? `${contact.name} (${contact.id})` : contact.id} asked for a human.\nLast message: ${text.slice(0, 300)}`);
      return;
    }

    await this.channel.setTyping?.(contact.id, true).catch(() => undefined);
    try {
      await this.reply(contact, userText, media.images);
    } finally {
      await this.channel.setTyping?.(contact.id, false).catch(() => undefined);
    }
  }

  private async reply(contact: ContactState, userText: string, images?: ChatMessage['images']) {
    const system: ChatMessage = { role: 'system', content: buildSystemPrompt(this.config, contact, new Date(this.now())) };
    const history = contact.history.slice(-this.config.memory.maxMessages);
    const reminder = rulesReminder(this.config);
    const current: ChatMessage = { role: 'user', content: reminder ? `${userText}\n\n${reminder}` : userText, ...(images?.length ? { images } : {}) };
    const convo: ChatMessage[] = [system, ...history, current];
    const specs = this.listTools().map(({ name, description, parameters }) => ({ name, description, parameters }));
    const sentNotes: string[] = [];
    let handedOff = false;

    const ctx: ToolContext = {
      contact,
      send: async msg => {
        await this.send(contact, msg);
        if (msg.type === 'text') sentNotes.push(msg.text);
        else sentNotes.push(`[sent ${msg.type}]\n${outboundToText(msg)}`);
      },
      remember: fact => {
        const f = fact.trim();
        if (!f || contact.facts.includes(f)) return;
        contact.facts.push(f);
        if (contact.facts.length > this.config.memory.maxFacts) contact.facts.splice(0, contact.facts.length - this.config.memory.maxFacts);
      },
      pause: minutes => {
        contact.pausedUntil = this.now() + (minutes ?? this.config.handoff.pauseMinutes) * 60_000;
        handedOff = true;
      },
      notifyOwners: t => this.notifyOwners(t)
    };

    let finalText = '';
    try {
      for (let round = 0; round <= this.config.maxToolRounds; round++) {
        const lastRound = round === this.config.maxToolRounds;
        const request = { messages: convo, tools: lastRound ? undefined : specs, temperature: this.config.model.temperature, maxTokens: this.config.model.maxTokens };
        let res;
        try {
          res = await this.llm.complete(request);
        } catch (error) {
          // Some models (local ones especially) can't take images: retry once without the photo.
          if (!current.images?.length) throw error;
          this.logger.warn(`The model rejected the photo (${error instanceof Error ? error.message : error}); retrying without it.`);
          delete current.images;
          current.content += '\n[The customer sent a photo, but this model cannot see images.]';
          res = await this.llm.complete(request);
        }
        if (!res.toolCalls.length || lastRound) {
          finalText = res.text;
          break;
        }
        convo.push({ role: 'assistant', content: res.text, toolCalls: res.toolCalls });
        for (const call of res.toolCalls) {
          const result = await this.runTool(call, ctx, contact);
          convo.push({ role: 'tool', content: result, toolCallId: call.id, name: call.name });
          if (call.name === 'handoff_to_human') this.emit('handoff', { contact, reason: String(call.arguments.reason ?? '') });
        }
      }
    } catch (error) {
      this.logger.error(`Model error while replying to ${contact.id}`, error);
      this.emit('agent.error', { contact, error });
      finalText = this.config.fallbackMessage;
    }

    if (finalText) await this.send(contact, { type: 'text', text: finalText });

    this.pushHistory(contact, { role: 'user', content: userText });
    const assistantRecord = [...sentNotes, finalText].filter(Boolean).join('\n');
    if (assistantRecord) this.pushHistory(contact, { role: 'assistant', content: assistantRecord });
    if (handedOff) this.logger.info(`Handed ${contact.id} to a human.`);
    await this.persist(contact);
  }

  private async runTool(call: ToolCall, ctx: ToolContext, contact: ContactState): Promise<string> {
    const tool = this.tools.get(call.name);
    let result: string;
    if (!tool) result = `Unknown tool "${call.name}".`;
    else {
      try {
        result = String((await tool.run(call.arguments, ctx)) ?? 'Done.');
      } catch (error) {
        this.logger.warn(`Tool ${call.name} failed`, error);
        result = `The tool failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    this.emit('tool.call', { contact, call, result });
    return result;
  }

  private pushHistory(contact: ContactState, msg: ChatMessage) {
    contact.history.push({ ...msg, at: msg.at ?? this.now(), ...(msg.role === 'assistant' && !msg.by ? { by: 'bot' as const } : {}) });
    const cap = this.config.memory.maxMessages * 2;
    if (contact.history.length > cap) contact.history.splice(0, contact.history.length - cap);
  }

  private async persist(contact: ContactState) {
    contact.updatedAt = this.now();
    await this.store.save(contact);
  }

  private async ownerCommand(from: ContactId, text: string) {
    const [cmd, arg, extra] = text.split(/\s+/);
    const reply = (t: string) => this.channel.send(from, { type: 'text', text: t });
    switch (cmd.toLowerCase()) {
      case '/pause':
      case '/resume': {
        const digits = digitsOnly(arg ?? '');
        if (!digits) return reply(`Usage: ${cmd} <number>${cmd === '/pause' ? ' [minutes]' : ''}`);
        const id = await this.addressForDigits(digits);
        if (cmd === '/pause') {
          const minutes = Number(extra) > 0 ? Number(extra) : this.config.handoff.pauseMinutes;
          await this.pause(id, minutes);
          return reply(`⏸️ Bot paused for ${digits} for ${minutes} min.`);
        }
        await this.resume(id);
        return reply(`▶️ Bot is answering ${digits} again.`);
      }
      case '/status': {
        const paused = (await this.store.list()).filter(c => this.isPaused(c));
        return reply(paused.length ? `Paused chats:\n${paused.map(c => `• ${c.name ?? ''} ${digitsOnly(c.id.split('@')[0])}`).join('\n')}` : 'No paused chats. 🐻');
      }
      default:
        return reply(HELP);
    }
  }
}
