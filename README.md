<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner-light.png" alt="OpenBear — your WhatsApp on autopilot">
</picture>

<b>Open source AI agent for WhatsApp.</b><br>Connect a number, give it a personality and your business info, and OpenBear answers your customers:<br>questions, bookings, orders. When it can't help, it hands the chat to a human.

<a href="#quickstart">Quickstart</a> · <a href="#features">Features</a> · <a href="#configure">Configure</a> · <a href="#sign-in-with-chatgpt-no-api-key">ChatGPT login</a> · <a href="#extend">Extend</a> · <a href="README.pt-BR.md">🇧🇷 Português</a>

</div>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6D4AFF?style=flat-square&labelColor=16121F" alt="MIT"></a>
  <a href="https://www.npmjs.com/package/@openbear/cli"><img src="https://img.shields.io/npm/v/@openbear/cli?style=flat-square&color=6D4AFF&labelColor=16121F&label=npm" alt="npm"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A520-6D4AFF?style=flat-square&labelColor=16121F" alt="Node 20+">
  <img src="https://img.shields.io/badge/TypeScript-strict-6D4AFF?style=flat-square&labelColor=16121F" alt="TypeScript">
  <a href="https://github.com/BerrySDK/BerryProtocol"><img src="https://img.shields.io/badge/built%20on-BerryProtocol-6D4AFF?style=flat-square&labelColor=16121F" alt="BerryProtocol"></a>
  <img src="https://img.shields.io/badge/PRs-welcome-6D4AFF?style=flat-square&labelColor=16121F" alt="PRs welcome">
</p>

## Quickstart

OpenBear comes with a panel: install it, open the browser and set everything up there (password, AI, what the assistant knows, WhatsApp QR code). Pick one:

**Docker**

```bash
docker run -d --name openbear -p 3000:3000 -v openbear:/data --restart unless-stopped ghcr.io/ferronatin/openbear
```

**On a server (VPS), with HTTPS on your domain**

```bash
curl -fsSL https://raw.githubusercontent.com/ferronatin/openbear/main/install.sh | sudo bash
```

**Guided installer (Docker or plain Node.js)**

```bash
npm create openbear@latest
```

Then open **http://localhost:3000**. Prefer config files and the terminal? `npx @openbear/cli chat` and `start` still work with an `openbear.config.ts` (see [Configure](#configure)).

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/chat-dark.png">
  <img src=".github/assets/chat-light.png" alt="A customer books a haircut through OpenBear on WhatsApp">
</picture>
</p>

## Features

<table>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-plug.svg" width="40" height="40" alt=""><br>
<b>Any model</b><br>
<sub>Anthropic, OpenAI, OpenRouter, Groq, Ollama, LM Studio, or <b>your ChatGPT account with no API key</b>.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-chat.svg" width="40" height="40" alt=""><br>
<b>Rich WhatsApp messages</b><br>
<sub>Buttons, lists, link and copy-code buttons, carousels, images and map pins, via BerryProtocol.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-memory.svg" width="40" height="40" alt=""><br>
<b>Memory per contact</b><br>
<sub>Recent history plus long-term facts ("prefers evenings") for every customer.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-persona.svg" width="40" height="40" alt=""><br>
<b>Human handoff</b><br>
<sub>On a keyword or when the model decides, the bot goes quiet and alerts the owners.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-control.svg" width="40" height="40" alt=""><br>
<b>Owner console</b><br>
<sub><code>/chats</code>, <code>/history</code>, <code>/pause</code>, <code>/send</code> in the terminal where the bot runs.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-tools.svg" width="40" height="40" alt=""><br>
<b>Custom tools</b><br>
<sub>Connect your calendar, catalog or API in a few lines of TypeScript.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-code.svg" width="40" height="40" alt=""><br>
<b>Plugins</b><br>
<sub>Hook into <code>message.in</code>, <code>message.out</code>, <code>handoff</code>, <code>tool.call</code> and more.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-server.svg" width="40" height="40" alt=""><br>
<b>Self-hosted</b><br>
<sub>Your server, your data. Conversations are plain JSON files in <code>.openbear/</code>.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-star.svg" width="40" height="40" alt=""><br>
<b>Photos & voice notes</b><br>
<sub>Reads photos customers send and understands voice notes (Groq or OpenAI). Each can be turned off.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-sliders.svg" width="40" height="40" alt=""><br>
<b>Rules it won't break</b><br>
<sub>List the business rules once; they lead the prompt and ride along with every customer message.</sub>
</td>
</tr>
</table>

## How it works

```
 WhatsApp ──► BerryProtocol ──► OpenBear agent ──► your model (Claude, GPT, Ollama, ChatGPT…)
                                   │   ▲
                 knowledge.md ─────┘   └──── tools · memory · plugins
                                   │
                                   └──► buttons / lists / text back to the customer
                                   └──► handoff alert to the owners
```

Each contact gets its own queue, history and facts. The agent only states what's in `knowledge.md` (hours, prices, address), so it doesn't make up prices.

## Configure

To configure with files instead, create `openbear.config.ts`, `knowledge.md` and `.env`:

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
| `model.provider` | `anthropic`, `openai` (any OpenAI-compatible API; set `baseURL`) or `chatgpt` |
| `model.baseURL` | e.g. `https://openrouter.ai/api/v1`, `http://localhost:11434/v1` (Ollama) |
| `rules` | Rules the agent always follows, even if a customer insists |
| `media.images` / `media.audio` | Read photos / understand voice notes (default `true`) |
| `media.transcription` | Speech-to-text (`baseURL`, `model`, `apiKey`). Default: Groq if `GROQ_API_KEY` is set, else OpenAI |
| `owners` | Numbers that get a WhatsApp alert when a customer needs a human |
| `ownerCommandsOnWhatsApp` | Also accept owner `/commands` sent on WhatsApp (default `false`: use the terminal) |
| `handoff.keywords` / `pauseMinutes` / `message` | Instant handoff without calling the model |
| `memory.dir` / `maxMessages` / `maxFacts` | Where and how much it remembers |
| `whatsapp.authMethod` | `qr` (default) or `pairing_code` with `whatsapp.phoneNumber` |
| `whatsapp.allowGroups` | Answer in groups too (default `false`) |
| `tools` / `disableTools` | Add your tools, turn built-in ones off |
| `plugins` | Extend the agent |

API keys go in `.env`: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `OPENBEAR_API_KEY`, plus `GROQ_API_KEY` for voice notes.

### Photos, voice notes and rules

- **Photos** go straight to the model (Claude, GPT and the ChatGPT login all read images). If a model can't, OpenBear retries without the photo.
- **Voice notes** are transcribed and handed to the model as text. Get a free key at [console.groq.com](https://console.groq.com) and put `GROQ_API_KEY=...` in `.env`.
- Turn either off with `media: { images: false }` or `media: { audio: false }`: the file isn't downloaded and the agent is told it can't see or hear it.
- **`rules`** sit at the top of the prompt and a short reminder rides on the newest customer message, where models pay the most attention.

### Owner console

`openbear start` reads commands in the same terminal: `/chats`, `/history <number>`, `/pause <number> [minutes]`, `/resume <number>`, `/send <number> <text>` (reply as the team; the bot steps back), `/status`, `/quit`.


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

> [!CAUTION]
> **Unofficial.** This uses the same device-code login and private backend as OpenAI's Codex CLI, not a public API. It can stop working at any time, it counts against your ChatGPT plan's limits, and running a business's customer-facing bot on a personal ChatGPT plan may go against OpenAI's terms. For production, use an API key.


## Extend

### Custom tools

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


### Plugins

```ts
import { definePlugin } from '@openbear/cli';

const logToSheet = definePlugin({
  name: 'log-to-sheet',
  setup(agent) {
    agent.on('handoff', ({ contact, reason }) => sendToMySheet(contact.id, reason));
  }
});
```


### Use it as a library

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

> [!WARNING]
> - OpenBear is **not affiliated with WhatsApp or Meta**.
> - The QR / pairing code connection (BerryProtocol) is **unofficial**. WhatsApp can restrict numbers that use it. Fine for testing; for a real business number, use the official WhatsApp Cloud API.
> - WhatsApp's business terms don't allow general-purpose AI assistants. OpenBear is built for businesses answering their own customers.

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

<p align="center"><br><img src=".github/assets/bear.svg" width="48" alt="OpenBear"><br><sub>Made with 💜 in Brazil</sub></p>
