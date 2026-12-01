# 🐻 OpenBear

**Open source AI agent for WhatsApp.** Connect a number, give it a personality and your business info, and OpenBear answers your customers: questions, bookings, orders. When it can't help, it hands the chat to a human.

> 🇧🇷 [Leia em português](#português)

```bash
npx @openbear/cli init   # answers a few questions, creates the config
npm install
npm run chat             # try it in the terminal
npm start                # scan the QR code with WhatsApp
```

## Features

- **Any model**: Anthropic, OpenAI, OpenRouter, Groq, Ollama, LM Studio (anything OpenAI-compatible), or **your ChatGPT account with no API key** (`openbear login`).
- **WhatsApp buttons and lists**: the agent offers time slots, products and menus as tappable options (via [BerryProtocol](https://github.com/BerrySDK/BerryProtocol)).
- **Memory per contact**: recent history plus long-term facts ("prefers evenings") for each customer.
- **Human handoff**: on a keyword or when the model decides, the bot goes quiet in that chat and alerts the owners.
- **Owner commands** from your own WhatsApp: `/pause <number> [minutes]`, `/resume <number>`, `/status`, `/help`.
- **Custom tools** in a few lines: connect your calendar, catalog or API.
- **Plugins**: listen to every event (`message.in`, `message.out`, `handoff`, `tool.call`, `agent.error`) and extend the agent.
- **Self-hosted**: your server, your data. Conversations are plain JSON files in `.openbear/`.

## Configure

`npx @openbear/cli init` creates `openbear.config.ts`, `knowledge.md` and `.env`:

```ts
import { readFileSync } from 'node:fs';
import { defineConfig } from '@openbear/cli';

export default defineConfig({
  name: 'Bia',
  persona: 'You are Bia, the virtual assistant for Leo’s Barbershop. Friendly and to the point.',
  language: 'en',
  timezone: 'America/New_York',
  knowledge: readFileSync(new URL('./knowledge.md', import.meta.url), 'utf8'),
  model: { provider: 'anthropic', model: 'claude-haiku-5-5' },
  owners: ['15551234567'],
  handoff: { keywords: ['human', 'real person'] }
});
```

The agent only states facts that are in `knowledge.md`: hours, prices, address, rules. Keep it up to date.

| Option | What it does |
|---|---|
| `model.provider` | `anthropic` or `openai` (any OpenAI-compatible API; set `baseURL`) |
| `model.baseURL` | e.g. `https://openrouter.ai/api/v1`, `http://localhost:11434/v1` (Ollama) |
| `owners` | Numbers that get handoff alerts and can run `/commands` |
| `handoff.keywords` / `pauseMinutes` / `message` | Instant handoff without calling the model |
| `memory.dir` / `maxMessages` / `maxFacts` | Where and how much it remembers |
| `whatsapp.authMethod` | `qr` (default) or `pairing_code` with `whatsapp.phoneNumber` |
| `whatsapp.allowGroups` | Answer in groups too (default `false`) |
| `tools` / `disableTools` | Add your tools, turn built-in ones off |
| `plugins` | Extend the agent |

API keys go in `.env`: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `OPENBEAR_API_KEY`.

## Sign in with ChatGPT (no API key)

Run these inside your project, after `npm install` (the CLI installs an `openbear` command):

```bash
npx openbear login     # shows a code: open auth.openai.com/codex/device, sign in, type it
npx openbear models    # account, plan and available models
npx openbear logout
```

```ts
model: { provider: 'chatgpt' }                    // your account's default model
model: { provider: 'chatgpt', model: 'model-id' } // pick one from `openbear models`
```

Tokens are stored encrypted (AES-256-GCM) in `.openbear/secrets/`, with the key in `.openbear/secrets/master.key` (mode 600) or in `OPENBEAR_MASTER_KEY`. Sessions refresh themselves.

> ⚠️ **Unofficial.** This uses the same device-code login and private backend as OpenAI's Codex CLI, not a public API. It can stop working at any time, it counts against your ChatGPT plan's limits, and running a business's customer-facing bot on a personal ChatGPT plan may go against OpenAI's terms. For production, use an API key.

## Custom tools

```ts
import { defineTool } from '@openbear/cli';

const checkSlots = defineTool<{ day: string }>({
  name: 'check_free_slots',
  description: 'Free appointment slots for a day (YYYY-MM-DD).',
  parameters: { type: 'object', properties: { day: { type: 'string' } }, required: ['day'] },
  run: async ({ day }) => JSON.stringify(await myCalendar.freeSlots(day))
});

export default defineConfig({ /* ... */ tools: [checkSlots] });
```

Built-in tools: `send_options` (buttons or list), `remember` (save a fact), `handoff_to_human`.

## Plugins

```ts
import { definePlugin } from '@openbear/cli';

const logToSheet = definePlugin({
  name: 'log-to-sheet',
  setup(agent) {
    agent.on('handoff', ({ contact, reason }) => sendToMySheet(contact.id, reason));
  }
});
```

## Use it as a library

```ts
import { Agent, FileStore, createLLM, BerryChannel } from '@openbear/cli';

const agent = new Agent({
  config,
  llm: createLLM(config.model),
  store: new FileStore('.openbear/contacts'),
  channel: new BerryChannel({ authMethod: 'qr' })
});
await agent.start();
```

`Channel` is a small interface (`start`, `send`, `setTyping`, `stop`), so other transports can be added without touching the agent.

## ⚠️ About WhatsApp

- OpenBear is **not affiliated with WhatsApp or Meta**.
- The QR / pairing code connection (BerryProtocol) is **unofficial**. WhatsApp can restrict numbers that use it. Fine for testing; for a real business number, use the official WhatsApp Cloud API.
- WhatsApp's business terms don't allow general-purpose AI assistants. OpenBear is built for businesses answering their own customers.

## Project layout

```
packages/
  core/            @openbear/core: agent loop, LLM providers, memory, tools, terminal channel
  provider-chatgpt/ @openbear/provider-chatgpt: ChatGPT login (device code, no API key)
  channel-berry/   @openbear/channel-berry: WhatsApp via BerryProtocol
  cli/             openbear: CLI (init, chat, start) + re-exports everything
examples/
  barbearia/       Example config with a custom tool
```

## Develop

```bash
npm install
npm run build
npm test
cd examples/barbearia && node ../../packages/cli/dist/bin.js chat
```

Requires Node.js 20+.

## License

MIT © Felipe Ferronato Krokoiz

---

## Português

**Agente de IA open source para WhatsApp.** Conecte um número, dê uma personalidade e as informações do seu negócio, e o OpenBear atende seus clientes: dúvidas, agendamentos, pedidos. Quando não consegue ajudar, passa a conversa pra uma pessoa.

```bash
npx @openbear/cli init   # responde algumas perguntas e cria a configuração
npm install
npm run chat             # testa no terminal
npm start                # escaneie o QR code com o WhatsApp
```

- Funciona com **qualquer modelo**: Anthropic, OpenAI, OpenRouter, Groq, Ollama, ou **sua conta do ChatGPT sem API key** (`npx openbear login`, não oficial).
- Manda **botões e listas** do WhatsApp (horários, produtos, cardápio).
- **Memória por contato** e **passagem pra humano** por palavra-chave ou decisão do agente.
- **Comandos do dono** pelo seu WhatsApp: `/pause <número> [minutos]`, `/resume <número>`, `/status`.
- Tudo que o agente sabe do negócio fica no `knowledge.md`. Ele não inventa preço nem horário.

A conexão por QR code não é oficial e o WhatsApp pode restringir o número. Pra número de empresa, use a API oficial (Cloud API).
