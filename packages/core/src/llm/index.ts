import { AnthropicLLM } from './anthropic.js';
import { OpenAICompatibleLLM } from './openai.js';
import type { LLM } from './types.js';

export * from './types.js';
export { AnthropicLLM } from './anthropic.js';
export { OpenAICompatibleLLM } from './openai.js';

export interface ModelConfig {
  /** `openai` covers every OpenAI-compatible API (OpenAI, OpenRouter, Groq, Ollama, LM Studio...). */
  provider: 'openai' | 'anthropic';
  model: string;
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
  const apiKey = resolveApiKey(cfg, env);
  if (cfg.provider === 'anthropic') {
    return new AnthropicLLM({ model: cfg.model, apiKey, baseURL: cfg.baseURL, maxTokens: cfg.maxTokens });
  }
  return new OpenAICompatibleLLM({ model: cfg.model, apiKey, baseURL: cfg.baseURL });
}
