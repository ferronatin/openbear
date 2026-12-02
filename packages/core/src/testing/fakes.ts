import type { CompletionRequest, CompletionResult, LLM } from '../llm/types.js';
import { outboundToText, type Channel, type ContactId, type InboundHandler, type InboundMessage, type OutboundMessage } from '../types.js';

/** LLM that replays scripted results and records every request. */
export class ScriptedLLM implements LLM {
  readonly id = 'scripted';
  readonly requests: CompletionRequest[] = [];
  constructor(private readonly script: (CompletionResult | Error | ((req: CompletionRequest) => CompletionResult))[]) {}
  async complete(req: CompletionRequest): Promise<CompletionResult> {
    this.requests.push(structuredClone(req));
    const next = this.script.shift();
    if (!next) return { text: '', toolCalls: [] };
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(req) : next;
  }
}

/** Channel that records what the agent sends and lets tests push messages in. */
export class MemoryChannel implements Channel {
  readonly name = 'memory';
  readonly sent: { to: ContactId; message: OutboundMessage }[] = [];
  private handler?: InboundHandler;
  async start(onMessage: InboundHandler) {
    this.handler = onMessage;
  }
  async send(to: ContactId, message: OutboundMessage) {
    this.sent.push({ to, message });
  }
  addressFor(digits: string) {
    return `${digits}@s.whatsapp.net`;
  }
  async stop() {}
  push(msg: Partial<InboundMessage> & { from: string; text: string }) {
    return this.handler!({ id: Math.random().toString(36).slice(2), timestamp: Date.now(), ...msg });
  }
  textsTo(to: string) {
    return this.sent.filter(s => s.to === to).map(s => outboundToText(s.message));
  }
}
