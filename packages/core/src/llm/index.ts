import { AnthropicLLM } from './anthropic.js';
import { OpenAICompatibleLLM } from './openai.js';
import type { LLM } from './types.js';

export * from './types.js';
export { AnthropicLLM } from './anthropic.js';
export { OpenAICompatibleLLM } from './openai.js';

export interface ModelConfig {
  /**
   * `openai` covers every OpenAI-compatible API (OpenAI, OpenRouter, Groq, Ollama, LM Studio...).
   * `chatgpt` uses a ChatGPT account through `openbear login` (no API key; unofficial).
   */
  provider: 'openai' | 'anthropic' | 'chatgpt';
  /** Required for `openai` and `anthropic`. For `chatgpt`, empty means the account's first model. */
  model?: string;
  /** `chatgpt` only: "low" | "medium" | "high" for models that support it. */
  reasoningEffort?: string;
  apiKey?: string;
  baseURL?: string;
  temperature?: number;
  maxTokens?: number;
}

export function resolveApiKey(cfg: ModelConfig, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (cfg.apiKey) return cfg.apiKey;
  if (env.OPENBEAR_API_KEY) return env.OPENBEAR_API_KEY;
  return cfg.provider === 'anthropic' ? env.ANTHROPIC_API_KEY : env.OPENAI_API_KEY;
}

export function createLLM(cfg: ModelConfig, env: NodeJS.ProcessEnv = process.env): LLM {
  if (cfg.provider === 'chatgpt') {
    throw new Error('The "chatgpt" provider lives in @openbear/provider-chatgpt. Use the openbear CLI or create a ChatGPTProvider.');
  }
  const model = cfg.model ?? '';
  const apiKey = resolveApiKey(cfg, env);
  if (cfg.provider === 'anthropic') {
    return new AnthropicLLM({ model, apiKey, baseURL: cfg.baseURL, maxTokens: cfg.maxTokens });
  }
  return new OpenAICompatibleLLM({ model, apiKey, baseURL: cfg.baseURL });
}
