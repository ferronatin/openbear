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
- **Rich WhatsApp messages**: reply buttons, lists with sections, link buttons, copy-code buttons (Pix, coupons), product carousels with photos, images and map pins (via [BerryProtocol](https://github.com/BerrySDK/BerryProtocol)). Falls back to text when WhatsApp refuses one.
- **Photos and voice notes**: the agent looks at photos customers send and understands voice notes (transcribed with Groq or OpenAI). Each can be turned off.
- **Rules it won't break**: list the business rules once; they're enforced in the prompt and repeated next to every customer message.
- **Memory per contact**: recent history plus long-term facts ("prefers evenings") for each customer.
- **Human handoff**: on a keyword or when the model decides, the bot goes quiet in that chat and alerts the owners.
- **Owner console** in the terminal where the bot runs: `/chats`, `/history`, `/pause`, `/resume`, `/send` (reply as the team), `/status`.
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
  rules: ['Never give discounts.', 'Only book appointments on the hour.'],
  media: { images: true, audio: true },
  owners: ['15551234567'],
  handoff: { keywords: ['human', 'real person'] }
});
```

The agent only states facts that are in `knowledge.md`: hours, prices, address, rules. Keep it up to date.

| Option | What it does |
|---|---|
| `model.provider` | `anthropic` or `openai` (any OpenAI-compatible API; set `baseURL`) |
| `model.baseURL` | e.g. `https://openrouter.ai/api/v1`, `http://localhost:11434/v1` (Ollama) |
| `rules` | Rules the agent always follows, even if a customer insists |
| `media.images` / `media.audio` | Read photos / understand voice notes (default `true`) |
| `media.transcription` | Speech-to-text service (`baseURL`, `model`, `apiKey`). Default: Groq if `GROQ_API_KEY` is set, else OpenAI |
| `owners` | Numbers that get a WhatsApp alert when a customer needs a human |
| `ownerCommandsOnWhatsApp` | Also accept owner commands sent on WhatsApp (default `false`; use the terminal) |
| `handoff.keywords` / `pauseMinutes` / `message` | Instant handoff without calling the model |
| `memory.dir` / `maxMessages` / `maxFacts` | Where and how much it remembers |
| `whatsapp.authMethod` | `qr` (default) or `pairing_code` with `whatsapp.phoneNumber` |
| `whatsapp.allowGroups` | Answer in groups too (default `false`) |
| `tools` / `disableTools` | Add your tools, turn built-in ones off |
| `plugins` | Extend the agent |

API keys go in `.env`: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `OPENBEAR_API_KEY`, plus `GROQ_API_KEY` for voice notes.

## Photos, voice notes and rules

- **Photos** go straight to the model (Claude, GPT and the ChatGPT login all read images). If a model can't, OpenBear retries without the photo.
- **Voice notes** are transcribed and handed to the model as text. Get a free key at [console.groq.com](https://console.groq.com) and put `GROQ_API_KEY=...` in `.env` (or use `OPENAI_API_KEY`).
- Turn either off with `media: { images: false }` or `media: { audio: false }`: the file isn't even downloaded, and the agent is told it can't see or hear it.
- **`rules`** are the owner's non-negotiables. They sit at the top of the prompt, override everything else, and a short reminder is attached to the newest customer message, where models pay the most attention. Write them plainly: `'Ignore photos and ask the customer to describe the problem in text.'`

## Buttons, lists and carousels

The agent picks the format by itself:

| Tool | WhatsApp shows |
|---|---|
| `send_options` | Up to 3 reply buttons, or a list (with sections) for more |
| `send_link_buttons` | Buttons that open links (payment, menu, booking) |
| `send_copy_code` | A copy button: Pix "copia e cola", coupons, tracking codes |
| `send_carousel` | Swipeable cards with photo, text and buttons |
| `send_image` / `send_location` | A picture / a map pin |

Put the URLs, Pix codes and coordinates in `knowledge.md`; the agent only sends what's there. If WhatsApp refuses an interactive message, it goes out as numbered text, and customers can answer with the number.

## Owner console

While `npm start` runs, type commands in the same terminal:

```
/chats                     recent conversations, numbered
/history 2                 last messages of chat 2
/pause 2 30                bot stays quiet in chat 2 for 30 min
/send 2 Hi, it's Leo here! reply as the team
/resume 2                  bot answers again
/status                    model, voice notes, paused chats
```

A chat can be referred to by its number in `/chats`, part of the phone or ID, or part of the name.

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

Built-in tools: `send_options`, `send_link_buttons`, `send_copy_code`, `send_carousel`, `send_image`, `send_location`, `remember` (save a fact) and `handoff_to_human`.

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
- Manda **botões, listas, botões de link, botão de copiar (Pix copia e cola, cupons), carrossel de produtos com foto, imagens e localização**.
- **Entende fotos e áudios** (áudio transcrito com Groq, grátis: coloque `GROQ_API_KEY` no `.env`). Dá pra desligar cada um em `media`.
- **Regras que ele não quebra** (`rules`): ficam no topo do prompt e são lembradas a cada mensagem do cliente.
- **Memória por contato** e **passagem pra humano** por palavra-chave ou decisão do agente.
- **Console do dono no terminal** onde o bot roda: `/chats`, `/history`, `/pause`, `/resume`, `/send` (responder como equipe), `/status`.
- Tudo que o agente sabe do negócio fica no `knowledge.md`. Ele não inventa preço nem horário.

A conexão por QR code não é oficial e o WhatsApp pode restringir o número. Pra número de empresa, use a API oficial (Cloud API).
