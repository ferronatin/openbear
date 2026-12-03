import type { ResolvedConfig } from './config.js';

/** Turns a voice note into text. */
export interface Transcriber {
  readonly id: string;
  transcribe(audio: Buffer, mimetype?: string): Promise<string>;
}

export interface OpenAITranscriberOptions {
  /** Any OpenAI-compatible endpoint with `/audio/transcriptions` (OpenAI, Groq, a local whisper server...). */
  baseURL?: string;
  model?: string;
  apiKey?: string;
  /** Hint for the spoken language, e.g. "pt". */
  language?: string;
  fetch?: typeof fetch;
}

const extensionFor = (mimetype = '') => {
  const m = mimetype.toLowerCase();
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
  if (m.includes('wav')) return 'wav';
  if (m.includes('webm')) return 'webm';
  return 'ogg'; // WhatsApp voice notes are ogg/opus
};

/** Speech-to-text through an OpenAI-compatible API. */
export class OpenAITranscriber implements Transcriber {
  readonly id: string;
  private readonly baseURL: string;
  private readonly model: string;

  constructor(private readonly opts: OpenAITranscriberOptions = {}) {
    this.baseURL = (opts.baseURL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.model = opts.model ?? 'whisper-1';
    this.id = `${new URL(this.baseURL).host}:${this.model}`;
  }

  async transcribe(audio: Buffer, mimetype?: string): Promise<string> {
    const ext = extensionFor(mimetype);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimetype || 'audio/ogg' }), `voice.${ext}`);
    form.append('model', this.model);
    if (this.opts.language) form.append('language', this.opts.language);
    form.append('response_format', 'json');
    const res = await (this.opts.fetch ?? fetch)(`${this.baseURL}/audio/transcriptions`, {
      method: 'POST',
      headers: this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {},
      body: form
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`Transcription failed (${res.status}): ${body.slice(0, 300)}`);
    try {
      return String((JSON.parse(body) as { text?: string }).text ?? '').trim();
    } catch {
      return body.trim();
    }
  }
}

/**
 * Picks a transcription service: the one in the config, else Groq (GROQ_API_KEY, free tier),
 * else OpenAI (OPENAI_API_KEY). Returns undefined when audio is off or nothing is available.
 */
export function createTranscriber(config: ResolvedConfig, env: NodeJS.ProcessEnv = process.env): Transcriber | undefined {
  if (!config.media.audio) return undefined;
  const language = config.language?.split('-')[0]?.toLowerCase() || undefined;
  const t = config.media.transcription;
  if (t && (t.baseURL || t.apiKey || t.model)) {
    const groq = t.baseURL?.includes('groq.com');
    return new OpenAITranscriber({
      baseURL: t.baseURL,
      model: t.model ?? (groq ? 'whisper-large-v3-turbo' : 'whisper-1'),
      apiKey: t.apiKey ?? (groq ? env.GROQ_API_KEY : env.OPENAI_API_KEY),
      language
    });
  }
  if (env.GROQ_API_KEY) {
    return new OpenAITranscriber({ baseURL: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo', apiKey: env.GROQ_API_KEY, language });
  }
  if (env.OPENAI_API_KEY) return new OpenAITranscriber({ model: 'whisper-1', apiKey: env.OPENAI_API_KEY, language });
  return undefined;
}

export const mimeFromImage = (mimetype?: string) => (mimetype && /^image\/(jpe?g|png|webp|gif)$/i.test(mimetype) ? mimetype.toLowerCase() : 'image/jpeg');
