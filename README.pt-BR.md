<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner-light.png" alt="OpenBear — your WhatsApp on autopilot">
</picture>

<b>Agente de IA open source para WhatsApp.</b><br>Conecte um número, dê uma personalidade e as informações do seu negócio, e o OpenBear atende seus clientes:<br>dúvidas, agendamentos, pedidos. Quando não consegue ajudar, passa a conversa pra uma pessoa.

<a href="#começo-rápido">Começo rápido</a> · <a href="#recursos">Recursos</a> · <a href="#configuração">Configuração</a> · <a href="#entrar-com-o-chatgpt-sem-api-key">Login do ChatGPT</a> · <a href="#estender">Estender</a> · <a href="README.md">🇺🇸 English</a>

</div>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6D4AFF?style=flat-square&labelColor=16121F" alt="MIT"></a>
  <a href="https://www.npmjs.com/package/@openbear/cli"><img src="https://img.shields.io/npm/v/@openbear/cli?style=flat-square&color=6D4AFF&labelColor=16121F&label=npm" alt="npm"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A520-6D4AFF?style=flat-square&labelColor=16121F" alt="Node 20+">
  <img src="https://img.shields.io/badge/TypeScript-strict-6D4AFF?style=flat-square&labelColor=16121F" alt="TypeScript">
  <a href="https://github.com/BerrySDK/BerryProtocol"><img src="https://img.shields.io/badge/built%20on-BerryProtocol-6D4AFF?style=flat-square&labelColor=16121F" alt="BerryProtocol"></a>
  <img src="https://img.shields.io/badge/PRs-welcome-6D4AFF?style=flat-square&labelColor=16121F" alt="PRs welcome">
</p>

## Começo rápido

```bash
npx @openbear/cli init   # responde algumas perguntas e cria a configuração
npm install
npm run chat             # testa no terminal primeiro
npm start                # escaneie o QR code com o WhatsApp (--debug pra logs detalhados)
```

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/chat-dark.png">
  <img src=".github/assets/chat-light.png" alt="Um cliente marca um corte de cabelo pelo OpenBear no WhatsApp">
</picture>
</p>

## Recursos

<table>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-plug.svg" width="40" height="40" alt=""><br>
<b>Qualquer modelo</b><br>
<sub>Anthropic, OpenAI, OpenRouter, Groq, Ollama, LM Studio, ou <b>sua conta do ChatGPT sem API key</b>.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-chat.svg" width="40" height="40" alt=""><br>
<b>Botões e listas</b><br>
<sub>Horários, produtos e cardápio como opções clicáveis no WhatsApp, via BerryProtocol.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-memory.svg" width="40" height="40" alt=""><br>
<b>Memória por contato</b><br>
<sub>Histórico recente e fatos de longo prazo ("prefere à noite") de cada cliente.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-persona.svg" width="40" height="40" alt=""><br>
<b>Passa pra humano</b><br>
<sub>Por palavra-chave ou decisão do modelo, o bot fica quieto e avisa os donos.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-control.svg" width="40" height="40" alt=""><br>
<b>Comandos do dono</b><br>
<sub><code>/pause</code>, <code>/resume</code>, <code>/status</code> direto do seu WhatsApp.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-tools.svg" width="40" height="40" alt=""><br>
<b>Ferramentas próprias</b><br>
<sub>Conecte sua agenda, catálogo ou API com poucas linhas de TypeScript.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src=".github/assets/icon-code.svg" width="40" height="40" alt=""><br>
<b>Plugins</b><br>
<sub>Escute <code>message.in</code>, <code>message.out</code>, <code>handoff</code>, <code>tool.call</code> e mais.</sub>
</td>
<td width="50%" valign="top">
<img src=".github/assets/icon-server.svg" width="40" height="40" alt=""><br>
<b>Self-hosted</b><br>
<sub>Seu servidor, seus dados. As conversas ficam em JSON simples em <code>.openbear/</code>.</sub>
</td>
</tr>
</table>

## Como funciona

```
 WhatsApp ──► BerryProtocol ──► agente OpenBear ──► seu modelo (Claude, GPT, Ollama, ChatGPT…)
                                   │   ▲
                 knowledge.md ─────┘   └──── ferramentas · memória · plugins
                                   │
                                   └──► botões / listas / texto de volta pro cliente
                                   └──► alerta de passagem pros donos
```

Cada contato tem sua própria fila, histórico e fatos. O agente só afirma o que está no `knowledge.md` (horários, preços, endereço), então não inventa preço.

## Configuração

`npx @openbear/cli init` cria `openbear.config.ts`, `knowledge.md` e `.env`:

```ts
import { readFileSync } from 'node:fs';
import { defineConfig } from '@openbear/cli';

export default defineConfig({
  name: 'Bia',
  persona: 'Você é a Bia, assistente virtual da Barbearia do Leo. Simpática e direta.',
  language: 'pt',
  timezone: 'America/Sao_Paulo',
  knowledge: readFileSync(new URL('./knowledge.md', import.meta.url), 'utf8'),
  model: { provider: 'anthropic', model: 'claude-haiku-5-5' },
  owners: ['5511999999999'],
  handoff: { keywords: ['atendente', 'humano'] }
});
```

| Opção | O que faz |
|---|---|
| `model.provider` | `anthropic`, `openai` (qualquer API compatível; use `baseURL`) ou `chatgpt` |
| `model.baseURL` | ex.: `https://openrouter.ai/api/v1`, `http://localhost:11434/v1` (Ollama) |
| `owners` | Números que recebem os alertas e podem usar os `/comandos` |
| `handoff.keywords` / `pauseMinutes` / `message` | Passagem pra humano na hora, sem chamar o modelo |
| `memory.dir` / `maxMessages` / `maxFacts` | Onde e quanto ele lembra |
| `whatsapp.authMethod` | `qr` (padrão) ou `pairing_code` com `whatsapp.phoneNumber` |
| `whatsapp.allowGroups` | Responder em grupos também (padrão `false`) |
| `tools` / `disableTools` | Adiciona suas ferramentas, desliga as nativas |
| `plugins` | Estende o agente |

As chaves de API ficam no `.env`: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` ou `OPENBEAR_API_KEY`.

## Entrar com o ChatGPT (sem API key)

Rode dentro do seu projeto, depois do `npm install` (a CLI instala o comando `openbear`):

```bash
npx openbear login     # mostra um código: abra auth.openai.com/codex/device, entre e digite
npx openbear models    # conta, plano e modelos disponíveis
npx openbear logout
```

```ts
model: { provider: 'chatgpt' }                     // modelo padrão da sua conta
model: { provider: 'chatgpt', model: 'id-do-modelo' } // escolha um em `openbear models`
```

Os tokens ficam criptografados (AES-256-GCM) em `.openbear/secrets/`, com a chave em `.openbear/secrets/master.key` (modo 600) ou em `OPENBEAR_MASTER_KEY`. A sessão se renova sozinha.

> [!CAUTION]
> **Não oficial.** Usa o mesmo login por código e o backend privado do Codex CLI da OpenAI, não uma API pública. Pode parar de funcionar a qualquer momento, conta nos limites do seu plano do ChatGPT, e rodar o atendimento de uma empresa num plano pessoal pode ir contra os termos da OpenAI. Em produção, use uma API key.

## Estender

### Ferramentas próprias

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

Ferramentas nativas: `send_options` (botões ou lista), `remember` (salva um fato), `handoff_to_human`.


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


### Usar como biblioteca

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

`Channel` é uma interface pequena (`start`, `send`, `setTyping`, `stop`), então dá pra adicionar outros transportes sem mexer no agente.


## ⚠️ Sobre o WhatsApp

> [!WARNING]
> - O OpenBear **não tem ligação com o WhatsApp nem com a Meta**.
> - A conexão por QR code / código de pareamento (BerryProtocol) **não é oficial**. O WhatsApp pode restringir números que usam. Serve pra testar; pra número de empresa, use a API oficial (WhatsApp Cloud API).
> - Os termos do WhatsApp Business não permitem assistentes de IA de uso geral. O OpenBear é feito pra empresas atenderem os próprios clientes.

## Estrutura do projeto

```
packages/
  core/            @openbear/core: agent loop, LLM providers, memory, tools, terminal channel
  provider-chatgpt/ @openbear/provider-chatgpt: ChatGPT login (device code, no API key)
  channel-berry/   @openbear/channel-berry: WhatsApp via BerryProtocol
  cli/             openbear: CLI (init, chat, start) + re-exports everything
examples/
  barbearia/       Example config with a custom tool
```


## Desenvolvimento

```bash
npm install
npm run build
npm test
cd examples/barbearia && node ../../packages/cli/dist/bin.js chat
```

Precisa de Node.js 20+.


## Licença

MIT © Felipe Ferronato Krokoiz

<p align="center"><br><img src=".github/assets/bear.svg" width="48" alt="OpenBear"><br><sub>Feito com 💜 no Brasil</sub></p>
