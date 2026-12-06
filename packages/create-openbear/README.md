# create-openbear

Installs [OpenBear](https://github.com/ferronatin/openbear), the open source AI assistant for WhatsApp, and opens its panel.

```bash
npm create openbear@latest
# or: npx create-openbear · pnpm create openbear · yarn create openbear · bun create openbear
```

It asks how to run it (Docker, plain Node.js, or a server), the folder and the port, starts OpenBear and opens **http://localhost:3000**. Everything else (password, AI, knowledge, WhatsApp QR code) is set up in the panel.

Keys: ↑↓ or numbers to pick, Enter to confirm, Esc to go back, Ctrl+C to cancel.

```
create-openbear [folder] [--lang pt|en|es] [--port 3000] [--yes]
```

On a server: `curl -fsSL https://raw.githubusercontent.com/ferronatin/openbear/main/install.sh | sudo bash`

MIT
