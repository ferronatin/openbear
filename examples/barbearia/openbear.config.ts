import { readFileSync } from 'node:fs';
import { defineConfig, defineTool } from '@openbear/cli';

// Example: a custom tool the agent can call. Replace with your own calendar/API.
const checkSlots = defineTool<{ day: string }>({
  name: 'check_free_slots',
  description: 'Returns the free haircut slots for a day (YYYY-MM-DD).',
  parameters: { type: 'object', properties: { day: { type: 'string' } }, required: ['day'] },
  run: ({ day }) => JSON.stringify({ day, free: ['10:00', '14:00', '16:30'] })
});

export default defineConfig({
  name: 'Bia',
  persona: 'Você é a Bia, atendente virtual da Barbearia do Leo. Simpática, direta e bem-humorada.',
  language: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  knowledge: readFileSync(new URL('./knowledge.md', import.meta.url), 'utf8'),
  model: {
    provider: (process.env.OPENBEAR_PROVIDER as 'openai' | 'anthropic') ?? 'anthropic',
    model: process.env.OPENBEAR_MODEL ?? 'claude-haiku-5-5',
    baseURL: process.env.OPENBEAR_BASE_URL
  },
  owners: [],
  handoff: { keywords: ['atendente', 'falar com humano'], message: 'Claro! Vou chamar o Leo, ele já te responde por aqui.' },
  tools: [checkSlots]
});
