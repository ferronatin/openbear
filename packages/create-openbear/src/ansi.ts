/** Terminal colors without dependencies. Truecolor when the terminal says so, 256 colors otherwise. */

const env = process.env;
export const colorOn = !env.NO_COLOR && (env.FORCE_COLOR ? env.FORCE_COLOR !== '0' : !!process.stdout.isTTY);
export const truecolor =
  colorOn && (/truecolor|24bit/i.test(env.COLORTERM ?? '') || !!env.WT_SESSION || env.TERM_PROGRAM === 'vscode' || env.TERM_PROGRAM === 'iTerm.app' || process.platform === 'win32');

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** Nearest xterm-256 color, for terminals without truecolor. */
function to256([r, g, b]: [number, number, number]) {
  const c = (v: number) => (v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40));
  return 16 + 36 * c(r) + 6 * c(g) + c(b);
}

export const fg = (hex: string) => (s: string) => {
  if (!colorOn) return s;
  const v = rgb(hex);
  return `${truecolor ? `\x1b[38;2;${v.join(';')}m` : `\x1b[38;5;${to256(v)}m`}${s}\x1b[39m`;
};
export const bgfg = (bgHex: string | null, fgHex: string | null, s: string) => {
  if (!colorOn) return s;
  const code = (hex: string, layer: 38 | 48) => {
    const v = rgb(hex);
    return truecolor ? `\x1b[${layer};2;${v.join(';')}m` : `\x1b[${layer};5;${to256(v)}m`;
  };
  return `${bgHex ? code(bgHex, 48) : ''}${fgHex ? code(fgHex, 38) : ''}${s}\x1b[0m`;
};

const wrap = (open: string, close: string) => (s: string) => (colorOn ? `\x1b[${open}m${s}\x1b[${close}m` : s);
export const bold = wrap('1', '22');
export const dim = wrap('2', '22');
export const italic = wrap('3', '23');
export const underline = wrap('4', '24');

export const PURPLE = '#6D4AFF';
export const LILAC = '#C4B5FD';
export const INK = '#16121F';
export const purple = fg('#8B6DFF');
export const lilac = fg(LILAC);
export const green = fg('#4ADE80');
export const red = fg('#F87171');
export const yellow = fg('#FBBF24');
export const gray = fg('#8A8494');

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
export const strip = (s: string) => s.replace(ANSI, '');

/** Display width (emojis and East Asian wide characters take two cells). */
export function width(s: string) {
  let w = 0;
  for (const ch of strip(s)) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0xfe0f || (cp >= 0x300 && cp <= 0x36f)) continue;
    w += cp >= 0x1f300 || (cp >= 0x2600 && cp <= 0x27bf) || (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xff00 && cp <= 0xff60) ? 2 : 1;
  }
  return w;
}

export const pad = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - width(s)));

/** Word-wraps plain text to n columns. */
export function wrapText(text: string, n: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/)) {
    if (cur && width(cur) + 1 + width(word) > n) {
      out.push(cur);
      cur = word;
    } else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) out.push(cur);
  return out;
}

/** Columns available for a card (never wider than the terminal). */
export const cardWidth = () => Math.max(40, Math.min(78, (process.stdout.columns ?? 80) - 4));

/** Rounded box, like the welcome card of Claude Code. */
export function box(lines: string[], opts: { color?: (s: string) => string; minWidth?: number; padding?: number } = {}) {
  const color = opts.color ?? purple;
  const p = opts.padding ?? 1;
  const inner = Math.max(opts.minWidth ?? 0, ...lines.map(width)) + p * 2;
  const top = color(`╭${'─'.repeat(inner)}╮`);
  const bottom = color(`╰${'─'.repeat(inner)}╯`);
  const body = lines.map(l => `${color('│')}${' '.repeat(p)}${pad(l, inner - p * 2)}${' '.repeat(p)}${color('│')}`);
  return [top, ...body, bottom].join('\n');
}

export const cursor = {
  hide: '\x1b[?25l',
  show: '\x1b[?25h',
  up: (n: number) => (n > 0 ? `\x1b[${n}A` : ''),
  clearDown: '\x1b[J',
  lineStart: '\r'
};
