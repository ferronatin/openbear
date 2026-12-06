import { rm } from 'node:fs/promises';
import { BerryChannel } from '@openbear/channel-berry';
import { Agent, createLLM, FileStore, OpenAITranscriber, type ChannelStatus, type CompletionRequest, type LLM, type Logger, type OpenBearConfig, type Transcriber } from '@openbear/core';
import { ChatGPTProvider, type LoginSession } from '@openbear/provider-chatgpt';
import { BASE_URLS, type DataStore, type Settings } from './data.js';

/** The model behind the agent can change from the panel without reconnecting WhatsApp. */
class SwitchLLM implements LLM {
  current: LLM | null = null;
  get id() {
    return this.current?.id ?? 'none';
  }
  complete(req: CompletionRequest) {
    if (!this.current) return Promise.reject(new Error('No AI configured yet: finish the setup in the panel.'));
    return this.current.complete(req);
  }
}

class SwitchTranscriber implements Transcriber {
  current: Transcriber | null = null;
  get id() {
    return this.current?.id ?? 'none';
  }
  transcribe(audio: Buffer, mimetype?: string) {
    if (!this.current) return Promise.reject(new Error('No transcription service.'));
    return this.current.transcribe(audio, mimetype);
  }
}

export interface WhatsAppState {
  state: ChannelStatus['state'] | 'off';
  qr?: string;
  reason?: string;
  at: number;
}

export interface Activity {
  at: number;
  dir: 'in' | 'out' | 'handoff';
  contact: string;
  text: string;
}

/**
 * The agent behind the panel: builds the config from the panel's settings, keeps WhatsApp connected,
 * and applies changes live (knowledge, persona, AI, bot on/off).
 */
export class PanelRuntime {
  readonly chatgpt: ChatGPTProvider;
  private readonly llm = new SwitchLLM();
  private readonly transcriber = new SwitchTranscriber();
  agent: Agent | null = null;
  wa: WhatsAppState = { state: 'off', at: Date.now() };
  aiError = '';
  login: { session: LoginSession; state: 'waiting' | 'done' | 'error'; error?: string } | null = null;
  readonly activity: Activity[] = [];
  readonly counts = { in: 0, out: 0, since: Date.now() };

  constructor(
    readonly data: DataStore,
    private readonly logger: Logger
  ) {
    this.chatgpt = new ChatGPTProvider({ secretsDir: data.path('secrets') });
  }

  /** The agent config, made from what the panel saved. */
  async config(): Promise<OpenBearConfig> {
    const s = await this.data.settings();
    const secrets = await this.data.secrets();
    return {
      name: s.name || 'Bia',
      persona: s.persona || `You are ${s.name || 'Bia'}, the virtual assistant for ${s.business || 'this business'}.`,
      knowledge: await this.data.knowledge(),
      language: s.lang === 'pt' ? 'pt-BR' : s.lang,
      timezone: s.timezone,
      rules: s.rules,
      model: this.modelConfig(s, secrets.apiKey),
      owners: s.owners,
      media: { images: s.images, audio: s.audio },
      handoff: { keywords: s.handoffKeywords, ...(s.handoffMessage ? { message: s.handoffMessage } : {}) },
      memory: { dir: this.data.path('memory') }
    };
  }

  private modelConfig(s: Settings, apiKey?: string): OpenBearConfig['model'] {
    if (s.provider === 'chatgpt') return { provider: 'chatgpt', ...(s.model ? { model: s.model } : {}) };
    if (s.provider === 'anthropic') return { provider: 'anthropic', model: s.model, apiKey };
    return { provider: 'openai', model: s.model, apiKey: apiKey || (s.provider === 'ollama' ? 'ollama' : undefined), baseURL: s.baseURL || BASE_URLS[s.provider] };
  }

  /** Points the agent at the AI chosen in the panel. Returns an error message when it can't. */
  async applyAi(): Promise<string> {
    const s = await this.data.settings();
    const secrets = await this.data.secrets();
    this.aiError = '';
    try {
      if (s.provider === 'chatgpt') {
        const st = await this.chatgpt.status();
        if (!st.connected) throw new Error('chatgpt_login');
        this.llm.current = new ChatGPTProvider({ secretsDir: this.data.path('secrets'), model: s.model || undefined });
      } else {
        if (!s.model) throw new Error('no_model');
        if ((s.provider === 'anthropic' || s.provider === 'openai' || s.provider === 'openrouter') && !secrets.apiKey) throw new Error('no_key');
        this.llm.current = createLLM(this.modelConfig(s, secrets.apiKey));
      }
    } catch (error) {
      this.llm.current = null;
      this.aiError = error instanceof Error ? error.message : String(error);
    }
    // Voice notes: a Groq key (free), or the OpenAI key when OpenAI answers.
    const audioKey = secrets.groqKey ? { baseURL: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo', apiKey: secrets.groqKey } : s.provider === 'openai' && secrets.apiKey ? { apiKey: secrets.apiKey } : null;
    this.transcriber.current = audioKey ? new OpenAITranscriber(audioKey) : null;
    return this.aiError;
  }

  get aiReady() {
    return !!this.llm.current;
  }

  get transcribes() {
    return !!this.transcriber.current;
  }

  /** Applies saved settings to the running agent (no reconnect). */
  async refresh() {
    await this.applyAi();
    const s = await this.data.settings();
    if (this.agent) {
      this.agent.updateConfig(await this.config());
      this.agent.enabled = s.botOn && s.setupDone && this.aiReady;
    }
  }

  /** Starts (or restarts) the WhatsApp connection. A QR shows up in the panel when it needs pairing. */
  async startWhatsApp() {
    await this.stopWhatsApp();
    await this.applyAi();
    const s = await this.data.settings();
    this.wa = { state: 'connecting', at: Date.now() };
    const channel = new BerryChannel({
      sessionId: 'openbear',
      dataDir: this.data.path('whatsapp'),
      authMethod: 'qr',
      logger: this.logger,
      onStatus: st => {
        this.wa = { state: st.state, qr: st.qr, reason: st.reason, at: st.at };
        if (st.state === 'open') this.logger.info('WhatsApp connected.');
      }
    });
    const agent = new Agent({ config: await this.config(), llm: this.llm, store: new FileStore(this.data.path('memory')), channel, transcriber: this.transcriber, logger: this.logger });
    agent.enabled = s.botOn && s.setupDone && this.aiReady;
    const note = (dir: Activity['dir'], contact: string, text: string) => {
      this.activity.unshift({ at: Date.now(), dir, contact: contact.split('@')[0], text: text.replace(/\s+/g, ' ').slice(0, 140) });
      this.activity.length = Math.min(this.activity.length, 30);
    };
    agent.on('message.in', ({ contact, message }) => {
      this.counts.in++;
      note('in', contact.id, message.text || (message.media ? `[${message.media.kind}]` : message.selectedId ? `[${message.selectedId}]` : ''));
    });
    agent.on('message.out', ({ contact, message }) => {
      this.counts.out++;
      note('out', contact.id, message.type === 'text' ? message.text : `[${message.type}]`);
    });
    agent.on('handoff', ({ contact, reason }) => note('handoff', contact.id, reason));
    this.agent = agent;
    await agent.start().catch(error => {
      this.wa = { state: 'closed', reason: error instanceof Error ? error.message : String(error), at: Date.now() };
      this.logger.error('WhatsApp failed to start', error);
    });
  }

  async stopWhatsApp() {
    const agent = this.agent;
    this.agent = null;
    if (agent) await agent.stop().catch(() => undefined);
    this.wa = { state: 'off', at: Date.now() };
  }

  /** Unlinks this WhatsApp: forgets the session and shows a new QR. */
  async logoutWhatsApp() {
    await this.stopWhatsApp();
    await rm(this.data.path('whatsapp'), { recursive: true, force: true });
    await this.startWhatsApp();
  }

  /* ---------- ChatGPT login (device code) ---------- */

  async startChatGPTLogin() {
    this.login?.session.cancel();
    const session = await this.chatgpt.startLogin();
    const login = { session, state: 'waiting' as 'waiting' | 'done' | 'error', error: undefined as string | undefined };
    this.login = login;
    session.done.then(
      async () => {
        login.state = 'done';
        await this.refresh();
      },
      error => {
        login.state = 'error';
        login.error = error instanceof Error ? error.message : String(error);
      }
    );
    return { userCode: session.userCode, verificationUrl: session.verificationUrl, expiresAt: session.expiresAt };
  }

  async chatgptLogout() {
    this.login?.session.cancel();
    this.login = null;
    await this.chatgpt.logout();
    await this.refresh();
  }

  /** A one-line answer from the configured AI, to check a key in the panel. */
  async testAi(): Promise<string> {
    await this.applyAi();
    if (!this.llm.current) throw new Error(this.aiError || 'no_ai');
    const s = await this.data.settings();
    const r = await this.llm.current.complete({
      messages: [
        { role: 'system', content: s.lang === 'pt' ? 'Responda em uma frase curta, em português.' : 'Answer in one short sentence.' },
        { role: 'user', content: s.lang === 'pt' ? 'Diga oi para o dono do negócio e diga que está pronto.' : 'Say hi to the business owner and say you are ready.' }
      ],
      maxTokens: 120
    });
    return r.text.trim() || '…';
  }
}
