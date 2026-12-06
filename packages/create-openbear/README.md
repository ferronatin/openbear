# create-openbear

Creates an [OpenBear](https://github.com/ferronatin/openbear) agent, the open source AI assistant for WhatsApp, step by step.

```bash
npm create openbear@latest
# or: npx create-openbear · pnpm create openbear · yarn create openbear · bun create openbear
```

It asks for the business, the assistant's name, the kind of business and which AI answers (ChatGPT login, Claude, OpenAI, OpenRouter or Ollama), writes `openbear.config.ts`, `knowledge.md`, `.env` and `package.json`, installs the dependencies, signs you in to ChatGPT when you pick it, and lets you start chatting or connect WhatsApp right away.

Keys: ↑↓ or numbers to pick, Enter to confirm, Esc to go back a step, Ctrl+C to cancel.

## Options

```
create-openbear [folder] [--lang pt|en|es] [--yes] [--skip-install]
```

- `--yes`: no questions (ChatGPT login, default names). Good for scripts.
- `--skip-install`: only write the files.

MIT
