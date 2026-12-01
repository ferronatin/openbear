# @openbear/provider-chatgpt

Use [OpenBear](https://github.com/ferronatin/openbear) with your ChatGPT account instead of an API key (device-code login, tokens encrypted at rest).

```bash
npx openbear login
```

```ts
model: { provider: 'chatgpt' }
```

> ⚠️ Unofficial: it uses the same private backend as OpenAI's Codex CLI, can stop working at any time and counts against your ChatGPT plan. For production, use an API key.

MIT
