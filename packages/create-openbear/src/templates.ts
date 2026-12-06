export type Provider = 'chatgpt' | 'anthropic' | 'openai' | 'openrouter' | 'ollama';
export type Kind = 'beauty' | 'food' | 'store' | 'health' | 'other';
export type Lang = 'pt' | 'en' | 'es';

export interface Answers {
  dir: string;
  lang: Lang;
  business: string;
  name: string;
  kind: Kind;
  timezone: string;
  provider: Provider;
  model: string;
  apiKey: string;
  owner: string;
  groqKey: string;
}

export const PRESETS: Record<Provider, { provider: 'openai' | 'anthropic' | 'chatgpt'; model: string; baseURL?: string; envKey: string; keyUrl?: string }> = {
  chatgpt: { provider: 'chatgpt', model: '', envKey: '' },
  anthropic: { provider: 'anthropic', model: 'claude-haiku-5-5', envKey: 'ANTHROPIC_API_KEY', keyUrl: 'https://console.anthropic.com/settings/keys' },
  openai: { provider: 'openai', model: '', envKey: 'OPENAI_API_KEY', keyUrl: 'https://platform.openai.com/api-keys' },
  openrouter: { provider: 'openai', model: '', baseURL: 'https://openrouter.ai/api/v1', envKey: 'OPENBEAR_API_KEY', keyUrl: 'https://openrouter.ai/keys' },
  ollama: { provider: 'openai', model: 'llama3.1', baseURL: 'http://localhost:11434/v1', envKey: '' }
};

export const LANGUAGE: Record<Lang, string> = { pt: 'pt-BR', en: 'en', es: 'es' };

const q = (s: string) => JSON.stringify(s);

export const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'meu-openbear';

const PERSONA: Record<Lang, (a: Answers) => string> = {
  pt: a => `Você é ${a.name}, atendente virtual de ${a.business}. Simpático, direto e prestativo. Responde rápido e sem enrolação.`,
  en: a => `You are ${a.name}, the virtual assistant for ${a.business}. Friendly, direct and helpful. You answer quickly and to the point.`,
  es: a => `Eres ${a.name}, asistente virtual de ${a.business}. Amable, directo y servicial. Respondes rápido y sin rodeos.`
};

const RULES: Record<Lang, string[]> = {
  pt: ['Nunca invente preços, horários ou promoções que não estão no knowledge.md.', 'Nunca dê descontos.'],
  en: ['Never invent prices, hours or deals that are not in knowledge.md.', 'Never give discounts.'],
  es: ['Nunca inventes precios, horarios ni promociones que no estén en knowledge.md.', 'Nunca des descuentos.']
};

const HANDOFF: Record<Lang, { keywords: string[]; message: string }> = {
  pt: { keywords: ['atendente', 'falar com humano', 'pessoa real'], message: 'Claro! Vou chamar alguém da equipe, já já te respondem por aqui.' },
  en: { keywords: ['human', 'real person', 'agent please'], message: 'Sure! I’m calling someone from the team, they’ll reply here soon.' },
  es: { keywords: ['humano', 'persona real', 'asesor'], message: '¡Claro! Llamo a alguien del equipo, te responden por aquí en un momento.' }
};

export function renderConfig(a: Answers): string {
  const p = PRESETS[a.provider];
  const model = [`provider: ${q(p.provider)}`, ...(a.model ? [`model: ${q(a.model)}`] : []), ...(p.baseURL ? [`baseURL: ${q(p.baseURL)}`] : [])].join(', ');
  const h = HANDOFF[a.lang];
  return `import { readFileSync } from 'node:fs';
import { defineConfig } from '@openbear/cli';

export default defineConfig({
  name: ${q(a.name)},
  persona: ${q(PERSONA[a.lang](a))},
  language: ${q(LANGUAGE[a.lang])},
  timezone: ${q(a.timezone)},
  // Everything about the business lives in knowledge.md: hours, prices, address, policies.
  knowledge: readFileSync(new URL('./knowledge.md', import.meta.url), 'utf8'),
  ${a.provider === 'chatgpt' ? '// ChatGPT login (no API key): run `npx openbear login`. Unofficial, may stop working.\n  ' : ''}model: { ${model} },
  // Rules the agent always follows, even if a customer insists. One per line.
  rules: [
${RULES[a.lang].map(r => `    ${q(r)}`).join(',\n')}
  ],
  // Photos and voice notes from customers. Voice notes need GROQ_API_KEY (free) or OPENAI_API_KEY in .env.
  media: { images: true, audio: true },
  // Your number (digits, with country code): gets an alert on WhatsApp when a customer needs a human.
  owners: [${a.owner ? q(a.owner) : ''}],
  handoff: {
    keywords: [${h.keywords.map(q).join(', ')}],
    message: ${q(h.message)}
  },
  whatsapp: { authMethod: 'qr' }
});
`;
}

/** knowledge.md: a starting point shaped for the kind of business, for the owner to fill in. */
export function renderKnowledge(a: Pick<Answers, 'business' | 'lang' | 'kind'>): string {
  if (a.lang !== 'pt') {
    const offer: Record<Kind, string> = {
      beauty: '## Services and prices\n- Haircut: $[PRICE] (30 min)\n- Beard: $[PRICE]\n\n## Booking\n- Bookings at least 2 hours in advance.\n- Cancellations up to 1 hour before.',
      food: '## Menu\n- [DISH]: $[PRICE]\n\n## Delivery\n- Area: [NEIGHBORHOODS]\n- Fee: $[FEE] · Time: 40 to 60 min\n- Payment: card, cash',
      store: '## Products\n- [PRODUCT]: $[PRICE]\n\n## Shipping and returns\n- Shipping: [HOW AND HOW LONG]\n- Returns: up to 7 days',
      health: '## Services\n- Appointment: $[PRICE]\n- Insurance accepted: [PLANS]\n\n## Booking\n- Bookings by WhatsApp, at least 1 day in advance.\n- Never give medical advice: book an appointment instead.',
      other: '## Services and prices\n- [SERVICE]: $[PRICE]'
    };
    return `# ${a.business}\n\n> Write everything the assistant needs to know here. It only answers from this file.\n\n## Opening hours\n- Monday to Friday: 9am to 6pm\n- Saturday: 9am to 1pm\n\n${offer[a.kind]}\n\n## Address\n[ADDRESS]\n\n## Frequent questions\n- [QUESTION]: [ANSWER]\n`;
  }
  const offer: Record<Kind, string> = {
    beauty: '## Serviços e preços\n- Corte: R$ [PREÇO] (30 min)\n- Barba: R$ [PREÇO]\n- Corte + barba: R$ [PREÇO]\n\n## Agendamento\n- Agendamentos com pelo menos 2 horas de antecedência.\n- Cancelamentos até 1 hora antes.',
    food: '## Cardápio\n- [PRATO]: R$ [PREÇO]\n- [BEBIDA]: R$ [PREÇO]\n\n## Entrega\n- Bairros atendidos: [BAIRROS]\n- Taxa: R$ [TAXA] · Tempo: 40 a 60 min\n- Pagamento: Pix, cartão e dinheiro (troco até R$ 100)',
    store: '## Produtos\n- [PRODUTO]: R$ [PREÇO]\n\n## Entrega e trocas\n- Envio: [COMO E PRAZO]\n- Trocas: até 7 dias após o recebimento\n- Pagamento: Pix, cartão (até 3x sem juros)',
    health: '## Atendimentos\n- Consulta: R$ [PREÇO]\n- Convênios aceitos: [CONVÊNIOS]\n\n## Agendamento\n- Agendamentos pelo WhatsApp, com 1 dia de antecedência.\n- Nunca dê orientação médica: ofereça marcar uma consulta.',
    other: '## Serviços e preços\n- [SERVIÇO]: R$ [PREÇO]'
  };
  return `# ${a.business}\n\n> Escreva aqui tudo que o atendente precisa saber. Ele só responde com base neste arquivo.\n\n## Horário de funcionamento\n- Segunda a sexta: 9h às 18h\n- Sábado: 9h às 13h\n\n${offer[a.kind]}\n\n## Endereço\n[ENDEREÇO]\n\n## Perguntas frequentes\n- [PERGUNTA]: [RESPOSTA]\n`;
}

export function renderEnv(a: Answers): string {
  const p = PRESETS[a.provider];
  const pt = a.lang === 'pt';
  const lines = ['# Secrets: never commit this file.'];
  if (p.envKey) lines.push(`${p.envKey}=${a.apiKey}`);
  lines.push(a.groqKey ? `GROQ_API_KEY=${a.groqKey}` : `# GROQ_API_KEY=   ${pt ? '(áudios: crie grátis em console.groq.com)' : '(voice notes: free at console.groq.com)'}`);
  return `${lines.join('\n')}\n`;
}

export function renderPackage(a: Answers, cliVersion: string): string {
  return `${JSON.stringify(
    {
      name: slug(a.business),
      private: true,
      type: 'module',
      scripts: { chat: 'openbear chat', start: 'openbear start', login: 'openbear login' },
      dependencies: { '@openbear/cli': `^${cliVersion}` }
    },
    null,
    2
  )}\n`;
}

export const GITIGNORE = ['node_modules/', '.env', '.openbear/'];
