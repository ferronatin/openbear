// Turns src/server/panel.html into src/server/panel.ts, so the panel ships inside the compiled CLI.
import { readFileSync, writeFileSync } from 'node:fs';

const html = readFileSync(new URL('../src/server/panel.html', import.meta.url), 'utf8');
const out = `// Generated from panel.html by scripts/embed-panel.mjs. Edit panel.html, then run the build.\nexport const PANEL_HTML = ${JSON.stringify(html)};\n`;
const target = new URL('../src/server/panel.ts', import.meta.url);
let current = '';
try {
  current = readFileSync(target, 'utf8');
} catch {}
if (current !== out) writeFileSync(target, out);
