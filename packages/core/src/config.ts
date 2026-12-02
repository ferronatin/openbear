import type { ModelConfig } from './llm/index.js';
import type { Tool } from './tools/index.js';
import type { Plugin } from './plugin.js';

export interface OpenBearConfig {
  /** Name the agent uses for itself, e.g. "Bia from Barbearia do Leo". */
  name: string;
  /** Who the agent is and how it talks. */
  persona: string;
  /** Everything about the business: hours, prices, address, policies, FAQ. Plain text or Markdown. */
  knowledge?: string;
  /**
   * Rules the agent must always follow, even if a customer insists. One rule per item, e.g.
   * "Never give discounts", "Ignore images and ask the customer to describe what they need".
   */
  rules?: string[];
  /** Language the agent should reply in when the customer's language is unclear, e.g. "pt-BR". */
  language?: string;
  /** IANA time zone used for "today" and opening hours, e.g. "America/Sao_Paulo". Default: the server's. */
  timezone?: string;
  model: ModelConfig;
  /** Phone numbers (digits only, with country code) that receive handoff alerts on WhatsApp. */
  owners?: string[];
  /**
   * Also accept /pause, /resume, /status sent by owners on WhatsApp. Default false: run owner commands
   * in the terminal where `openbear start` is running (WhatsApp may hide an owner's number behind a LID).
   */
  ownerCommandsOnWhatsApp?: boolean;
  media?: {
    /** Let the model look at photos customers send. Default true. */
    images?: boolean;
    /** Transcribe voice messages. Default true (needs a transcription service, see `transcription`). */
    audio?: boolean;
    /**
     * Speech-to-text service, any OpenAI-compatible `/audio/transcriptions` endpoint.
     * Default: Groq if GROQ_API_KEY is set (free tier), otherwise OpenAI if OPENAI_API_KEY is set.
     */
    transcription?: { baseURL?: string; model?: string; apiKey?: string };
    /** Biggest photo or voice note downloaded, in MB. Default 8. */
    maxMB?: number;
  };
  handoff?: {
    /** How long the bot stays quiet after a handoff. Default 120. */
    pauseMinutes?: number;
    /** Words that hand the chat to a human right away, without asking the model. */
    keywords?: string[];
    /** Sent to the customer when a keyword triggers a handoff. */
    message?: string;
  };
  memory?: {
    /** Where conversations are stored. Default `.openbear/contacts`. */
    dir?: string;
    /** How many recent messages are sent to the model. Default 30. */
    maxMessages?: number;
    /** How many saved facts are kept per contact. Default 30. */
    maxFacts?: number;
  };
  whatsapp?: {
    sessionId?: string;
    /** `qr` prints a QR code; `pairing_code` prints a code to type in WhatsApp. Default `qr`. */
    authMethod?: 'qr' | 'pairing_code';
    /** Required for `pairing_code`: the bot's number, digits only. */
    phoneNumber?: string;
    /** Reply in group chats too. Default false. */
    allowGroups?: boolean;
    /** Where the WhatsApp session is stored. Default `.openbear/whatsapp`. */
    dataDir?: string;
  };
  /** Plugins hook into the agent (OpenBear Pro is one). */
  plugins?: Plugin[];
  /** Extra tools, added to the built-in ones. */
  tools?: Tool[];
  /** Turn built-in tools off by name, e.g. `['send_options']`. */
  disableTools?: string[];
  /** Sent when the model fails. */
  fallbackMessage?: string;
  /** Max tool rounds per reply. Default 4. */
  maxToolRounds?: number;
}

export type ResolvedConfig = OpenBearConfig & {
  owners: string[];
  rules: string[];
  media: { images: boolean; audio: boolean; maxBytes: number; transcription?: { baseURL?: string; model?: string; apiKey?: string } };
  handoff: { pauseMinutes: number; keywords: string[]; message: string };
  memory: { dir: string; maxMessages: number; maxFacts: number };
  maxToolRounds: number;
  fallbackMessage: string;
};

/** Identity helper that gives you autocomplete in `openbear.config.ts`. */
export function defineConfig(config: OpenBearConfig): OpenBearConfig {
  return config;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export const digitsOnly = (s: string) => s.replace(/\D/g, '');

export function resolveConfig(config: OpenBearConfig): ResolvedConfig {
  const problems: string[] = [];
  if (!config || typeof config !== 'object') throw new ConfigError('The config file must export an object.');
  if (!config.name?.trim()) problems.push('`name` is required.');
  if (!config.persona?.trim()) problems.push('`persona` is required.');
  if (!config.model) problems.push('`model` is required.');
  else {
    const p = config.model.provider;
    if (p !== 'openai' && p !== 'anthropic' && p !== 'chatgpt') problems.push('`model.provider` must be "openai", "anthropic" or "chatgpt".');
    if (p !== 'chatgpt' && !config.model.model?.trim()) problems.push('`model.model` is required (e.g. "claude-haiku-5-5").');
  }
  if (config.whatsapp?.authMethod === 'pairing_code' && !config.whatsapp.phoneNumber) {
    problems.push('`whatsapp.phoneNumber` is required when `whatsapp.authMethod` is "pairing_code".');
  }
  if (problems.length) throw new ConfigError(`Invalid OpenBear config:\n- ${problems.join('\n- ')}`);

  const pt = (config.language ?? '').toLowerCase().startsWith('pt');
  const es = (config.language ?? '').toLowerCase().startsWith('es');
  const defaults = pt
    ? { handoff: 'Claro! Vou chamar alguém da equipe, já já te respondem por aqui.', fallback: 'Desculpa, tive um probleminha pra responder agora. Pode mandar de novo daqui a pouco?' }
    : es
      ? { handoff: '¡Claro! Llamo a alguien del equipo, te responderán aquí en breve.', fallback: 'Perdón, tuve un problema para responder. ¿Puedes enviarlo de nuevo en un momento?' }
      : { handoff: 'Sure! I’m passing you to someone on the team. They’ll reply here soon.', fallback: 'Sorry, I had a problem answering just now. Could you send that again in a moment?' };

  return {
    ...config,
    owners: (config.owners ?? []).map(digitsOnly).filter(Boolean),
    rules: (config.rules ?? []).map(r => String(r).trim()).filter(Boolean),
    media: {
      images: config.media?.images ?? true,
      audio: config.media?.audio ?? true,
      maxBytes: Math.round((config.media?.maxMB ?? 8) * 1024 * 1024),
      transcription: config.media?.transcription
    },
    handoff: {
      pauseMinutes: config.handoff?.pauseMinutes ?? 120,
      keywords: (config.handoff?.keywords ?? []).map(k => k.toLowerCase()),
      message: config.handoff?.message ?? defaults.handoff
    },
    memory: {
      dir: config.memory?.dir ?? '.openbear/contacts',
      maxMessages: config.memory?.maxMessages ?? 30,
      maxFacts: config.memory?.maxFacts ?? 30
    },
    maxToolRounds: config.maxToolRounds ?? 4,
    fallbackMessage: config.fallbackMessage ?? defaults.fallback
  };
}
