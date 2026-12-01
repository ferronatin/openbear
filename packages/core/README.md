# @openbear/core

The engine behind [OpenBear](https://github.com/ferronatin/openbear), the open source AI agent for WhatsApp: the agent loop, LLM providers (Anthropic and any OpenAI-compatible API), per-contact memory, built-in tools (`send_options`, `remember`, `handoff_to_human`), the console channel and the plugin system.

Most people should install the [`@openbear/cli`](https://www.npmjs.com/package/@openbear/cli) CLI instead:

```bash
npx @openbear/cli init
```

Use this package directly only if you are embedding OpenBear in your own app or writing a new channel. See [the docs](https://github.com/ferronatin/openbear#use-it-as-a-library).

MIT
