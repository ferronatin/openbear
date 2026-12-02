import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';

type Provider = 'chatgpt' | 'openai' | 'anthropic' | 'openrouter' | 'ollama';

interface Answers {
  name: string;
  business: string;
  language: string;
  timezone: string;
  provider: Provider;
  model: string;
  apiKey: string;
  owner: string;
}

const PRESETS: Record<Provider, { provider: 'openai' | 'anthropic' | 'chatgpt'; model: string; baseURL?: string; envKey: string }> = {
  chatgpt: { provider: 'chatgpt', model: '', envKey: '' },
  anthropic: { provider: 'anthropic', model: 'claude-haiku-5-5', envKey: 'ANTHROPIC_API_KEY' },
  openai: { provider: 'openai', model: '', envKey: 'OPENAI_API_KEY' },
  openrouter: { provider: 'openai', model: '', baseURL: 'https://openrouter.ai/api/v1', envKey: 'OPENBEAR_API_KEY' },
  ollama: { provider: 'openai', model: 'llama3.1', baseURL: 'http://localhost:11434/v1', envKey: '' }
};

const q = (s: string) => JSON.stringify(s);

export function renderConfig(a: Answers): string {
  const p = PRESETS[a.provider];
  const model = [`provider: ${q(p.provider)}`, ...(a.model ? [`model: ${q(a.model)}`] : []), ...(p.baseURL ? [`baseURL: ${q(p.baseURL)}`] : [])].join(', ');
  const pt = a.language.toLowerCase().startsWith('pt');
  return `import { readFileSync } from 'node:fs';
import { defineConfig } from '@openbear/cli';

export default defineConfig({
  name: ${q(a.name)},
  persona: ${q(
    pt
      ? `Você é ${a.name}, atendente virtual de ${a.business}. Simpático, direto e prestativo. Responde rápido e sem enrolação.`
      : `You are ${a.name}, the virtual assistant for ${a.business}. Friendly, direct and helpful. You answer quickly and to the point.`
  )},
  language: ${q(a.language)},
  timezone: ${q(a.timezone)},
  // Everything about the business lives in knowledge.md: hours, prices, address, policies.
  knowledge: readFileSync(new URL('./knowledge.md', import.meta.url), 'utf8'),
  ${a.provider === 'chatgpt' ? `// ChatGPT login (no API key): run \`npx openbear login\`. Unofficial, may stop working.\n  ` : ''}model: { ${model} },
  // Rules the agent always follows, even if a customer insists. One per line.
  rules: [
    ${pt ? `'Nunca invente preços, horários ou promoções que não estão no knowledge.md.',
    'Nunca dê descontos.'` : `'Never invent prices, hours or deals that are not in knowledge.md.',
    'Never give discounts.'`}
  ],
  // Photos and voice notes from customers. Voice notes need GROQ_API_KEY (free) or OPENAI_API_KEY in .env.
  media: { images: true, audio: true },
  // Your number (digits, with country code): gets an alert on WhatsApp when a customer needs a human.
  // Owner commands (/chats, /pause, /send...) are typed in the terminal where \`npm start\` runs.
  owners: [${a.owner ? q(a.owner) : ''}],
  handoff: {
    keywords: ${pt ? `['atendente', 'falar com humano', 'pessoa real']` : `['human', 'real person', 'agent please']`},
    message: ${q(pt ? 'Claro! Vou chamar alguém da equipe, já já te respondem por aqui.' : 'Sure! I’m calling someone from the team, they’ll reply here soon.')}
  },
  whatsapp: { authMethod: 'qr' }
});
`;
}

export function renderKnowledge(a: Pick<Answers, 'business' | 'language'>): string {
  if (a.language.toLowerCase().startsWith('pt')) {
    return `# ${a.business}

> Escreva aqui tudo que o atendente precisa saber. Ele só responde com base neste arquivo.

## Horário de funcionamento
- Segunda a sexta: 9h às 18h
- Sábado: 9h às 13h

## Serviços e preços
- [SERVIÇO]: R$ [PREÇO]

## Endereço
[ENDEREÇO]

## Regras
- Agendamentos com pelo menos 2 horas de antecedência.
- Cancelamentos até 1 hora antes.
`;
  }
  return `# ${a.business}

> Write everything the assistant needs to know here. It only answers from this file.

## Opening hours
- Monday to Friday: 9am to 6pm
- Saturday: 9am to 1pm

## Services and prices
- [SERVICE]: $[PRICE]

## Address
[ADDRESS]

## Rules
- Bookings at least 2 hours in advance.
- Cancellations up to 1 hour before.
`;
}

async function ask(rl: ReturnType<typeof createInterface>, label: string, fallback = ''): Promise<string> {
  const v = (await rl.question(`${label}${fallback ? ` \x1b[2m(${fallback})\x1b[0m` : ''}: `)).trim();
  return v || fallback;
}

export async function runInit(dir = '.') {
  const root = resolve(dir);
  await mkdir(root, { recursive: true });
  if (existsSync(join(root, 'openbear.config.ts'))) {
    console.log('openbear.config.ts already exists here. Nothing to do.');
    return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.log('\n\x1b[35m🐻 OpenBear setup\x1b[0m\n');
  const language = await ask(rl, 'Language for replies (pt-BR, en, es...)', 'pt-BR');
  const pt = language.toLowerCase().startsWith('pt');
  const business = await ask(rl, pt ? 'Nome do negócio' : 'Business name', pt ? 'Minha Loja' : 'My Store');
  const name = await ask(rl, pt ? 'Nome do atendente' : 'Assistant name', 'Bia');
  const timezone = await ask(rl, pt ? 'Fuso horário' : 'Time zone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo');
  const providerRaw = (await ask(rl, 'Model provider: anthropic | openai | openrouter | ollama | chatgpt (login, no key)', 'anthropic')).toLowerCase() as Provider;
  const provider: Provider = providerRaw in PRESETS ? providerRaw : 'anthropic';
  const preset = PRESETS[provider];
  const model =
    provider === 'chatgpt'
      ? await ask(rl, pt ? 'Modelo (vazio = o primeiro da sua conta)' : 'Model (empty = your account’s first)')
      : await ask(rl, pt ? 'Modelo' : 'Model', preset.model || (provider === 'openrouter' ? 'provider/model-name' : ''));
  const apiKey = preset.envKey ? await ask(rl, `${preset.envKey} (${pt ? 'fica só no .env' : 'stays in .env only'})`) : '';
  const owner = (await ask(rl, pt ? 'Seu WhatsApp, só números com DDI (ex. 5511999999999)' : 'Your WhatsApp, digits with country code')).replace(/\D/g, '');
  const groqKey = await ask(rl, pt ? 'GROQ_API_KEY pra entender áudios (opcional, grátis em console.groq.com)' : 'GROQ_API_KEY to understand voice notes (optional, free at console.groq.com)');
  rl.close();

  const answers: Answers = { name, business, language, timezone, provider, model, apiKey, owner };
  await writeFile(join(root, 'openbear.config.ts'), renderConfig(answers));
  await writeFile(join(root, 'knowledge.md'), renderKnowledge(answers));
  const env = [
    ...(preset.envKey ? [`${preset.envKey}=${apiKey}`] : []),
    groqKey ? `GROQ_API_KEY=${groqKey}` : `# GROQ_API_KEY=   ${pt ? '(áudios: crie grátis em console.groq.com)' : '(voice notes: free at console.groq.com)'}`
  ];
  await writeFile(join(root, '.env'), `${env.join('\n')}\n`);

  const gi = join(root, '.gitignore');
  const giText = existsSync(gi) ? await readFile(gi, 'utf8') : '';
  const need = ['node_modules/', '.env', '.openbear/'].filter(l => !giText.split('\n').includes(l));
  if (need.length) await writeFile(gi, `${giText}${giText && !giText.endsWith('\n') ? '\n' : ''}${need.join('\n')}\n`);

  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) {
    await writeFile(
      pkgPath,
      JSON.stringify(
        {
          name: business.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'my-openbear',
          private: true,
          type: 'module',
          scripts: { chat: 'openbear chat', start: 'openbear start' },
          dependencies: { '@openbear/cli': '^0.2.0' }
        },
        null,
        2
      ) + '\n'
    );
  }

  console.log(`\n\x1b[32m✓\x1b[0m ${pt ? 'Pronto! Próximos passos' : 'Done! Next steps'}:\n`);
  if (dir !== '.') console.log(`  cd ${dir}`);
  console.log('  npm install');
  if (provider === 'chatgpt') console.log(`  npx openbear login   ${pt ? '# entra com sua conta do ChatGPT' : '# sign in with your ChatGPT account'}`);
  console.log(`  ${pt ? 'edite o knowledge.md com as informações do seu negócio' : 'fill in knowledge.md with your business info'}`);
  console.log(`  npm run chat    ${pt ? '# testa no terminal' : '# try it in the terminal'}`);
  console.log(`  npm start       ${pt ? '# conecta no WhatsApp (QR code)' : '# connect to WhatsApp (QR code)'}\n`);
}
