import { emitKeypressEvents } from 'node:readline';
import { createInterface, type Interface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { bold, cursor, dim, gray, green, lilac, purple, red, strip, width, yellow } from './ansi.js';

/** Returned by a prompt when the person pressed Esc: go back one step. */
export const BACK = Symbol('back');
export type Back = typeof BACK;

export class Cancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

interface Key {
  name?: string;
  sequence?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
}

export interface IO {
  input: Readable & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown };
  output: Writable & { columns?: number; isTTY?: boolean };
}

const defaultIO = (): IO => ({ input: process.stdin, output: process.stdout });

export const BAR = gray('│');

/** The little help lines under each prompt. */
const HELP = {
  pt: { move: '↑↓ mover', pick: 'Enter escolher', ok: 'Enter confirmar', back: 'Esc voltar', going: '← voltando', empty: '(vazio)', yes: 'Sim', no: 'Não' },
  en: { move: '↑↓ move', pick: 'Enter select', ok: 'Enter confirm', back: 'Esc back', going: '← going back', empty: '(empty)', yes: 'Yes', no: 'No' }
};
let h = HELP.en;
export function promptLanguage(lang: 'pt' | 'en' | 'es') {
  h = lang === 'pt' ? HELP.pt : HELP.en;
}
const ACTIVE = purple('◆');
const DONE = lilac('◇');
const WARN = yellow('▲');

/** The rails on the left that tie the steps together. */
export function line(text = '', out: Writable = process.stdout) {
  out.write(`${BAR}  ${text}\n`);
}

export interface Option<T> {
  value: T;
  label: string;
  hint?: string;
  /** Shown highlighted, e.g. "recomendado". */
  badge?: string;
}

/** Draws a frame in place: each redraw replaces the previous one. */
class Frame {
  private rows = 0;
  constructor(private readonly out: IO['output']) {}

  draw(text: string) {
    const cols = Math.max(20, this.out.columns ?? 80);
    const rows = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(width(l) / cols)), 0);
    this.out.write(`${this.rows > 1 ? cursor.up(this.rows - 1) : ''}${cursor.lineStart}${cursor.clearDown}${text}`);
    this.rows = rows;
  }

  done(text: string) {
    this.draw(text);
    this.out.write('\n');
    this.rows = 0;
  }
}

/** Runs one interactive prompt on raw keypresses. */
function interactive<R>(io: IO, setup: (api: { key: (fn: (str: string | undefined, key: Key) => void) => void; finish: (value: R) => void }) => void): Promise<R> {
  return new Promise<R>((resolve, reject) => {
    const { input, output } = io;
    emitKeypressEvents(input);
    const wasRaw = (input as { isRaw?: boolean }).isRaw;
    input.setRawMode?.(true);
    input.resume();
    output.write(cursor.hide);
    let handler: (str: string | undefined, key: Key) => void = () => {};
    const onKey = (str: string | undefined, key: Key = {}) => {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        reject(new Cancelled());
        return;
      }
      handler(str, key);
    };
    const cleanup = () => {
      input.off('keypress', onKey);
      input.setRawMode?.(!!wasRaw);
      input.pause();
      output.write(cursor.show);
    };
    input.on('keypress', onKey);
    setup({
      key: fn => (handler = fn),
      finish: value => {
        cleanup();
        resolve(value);
      }
    });
  });
}

/* ---------- fallback for pipes and CI (no arrow keys) ---------- */

let lines: Interface | null = null;
let queue: string[] = [];
let waiting: ((l: string | null) => void) | null = null;
let ended = false;
function readLine(io: IO): Promise<string | null> {
  if (!lines) {
    lines = createInterface({ input: io.input, terminal: false });
    lines.on('line', l => (waiting ? (waiting(l), (waiting = null)) : queue.push(l)));
    lines.on('close', () => {
      ended = true;
      waiting?.(null);
    });
  }
  if (queue.length) return Promise.resolve(queue.shift()!);
  if (ended) return Promise.resolve(null);
  return new Promise(r => (waiting = r));
}
export function closePrompts() {
  lines?.close();
  lines = null;
  queue = [];
  ended = false;
}

const tty = (io: IO) => !!io.input.isTTY && typeof io.input.setRawMode === 'function';

/* ---------- select ---------- */

export async function select<T>(opts: { message: string; options: Option<T>[]; initial?: T; io?: IO; canGoBack?: boolean }): Promise<T | Back> {
  const io = opts.io ?? defaultIO();
  const start = Math.max(0, opts.options.findIndex(o => o.value === opts.initial));
  if (!tty(io)) {
    io.output.write(`${ACTIVE}  ${bold(opts.message)}\n`);
    opts.options.forEach((o, i) => io.output.write(`${BAR}  ${i + 1}. ${o.label}${o.hint ? dim(` · ${o.hint}`) : ''}\n`));
    io.output.write(`${BAR}  ${dim(`(1-${opts.options.length}, Enter = ${start + 1})`)} `);
    const l = (await readLine(io)) ?? '';
    const n = Number(l.trim());
    const pick = opts.options[Number.isInteger(n) && n >= 1 && n <= opts.options.length ? n - 1 : start];
    io.output.write(`${BAR}  ${lilac(pick.label)}\n${BAR}\n`);
    return pick.value;
  }
  const frame = new Frame(io.output);
  return interactive<T | Back>(io, ({ key, finish }) => {
    let i = start;
    const render = () => {
      const rows = opts.options.map((o, n) => {
        const on = n === i;
        const num = `${n + 1}.`;
        const label = on ? purple(bold(o.label)) : o.label;
        const badge = o.badge ? ` ${on ? lilac(`(${o.badge})`) : dim(`(${o.badge})`)}` : '';
        const hint = o.hint ? `  ${dim(o.hint)}` : '';
        return `${BAR}  ${on ? purple('❯') : ' '} ${on ? purple(num) : dim(num)} ${label}${badge}${hint}`;
      });
      const help = dim(`${h.move} · ${h.pick}${opts.canGoBack ? ` · ${h.back}` : ''}`);
      frame.draw([`${ACTIVE}  ${bold(opts.message)}`, ...rows, `${BAR}  ${help}`].join('\n'));
    };
    render();
    key((str, k) => {
      if (k.name === 'up' || k.name === 'k') i = (i - 1 + opts.options.length) % opts.options.length;
      else if (k.name === 'down' || k.name === 'j' || k.name === 'tab') i = (i + 1) % opts.options.length;
      else if (str && /^[1-9]$/.test(str) && Number(str) <= opts.options.length) i = Number(str) - 1;
      else if (k.name === 'return' || k.name === 'enter') {
        frame.done(`${DONE}  ${opts.message}\n${BAR}  ${lilac(opts.options[i].label)}\n${BAR}`);
        return finish(opts.options[i].value);
      } else if (k.name === 'escape' && opts.canGoBack) {
        frame.done(`${DONE}  ${dim(opts.message)}\n${BAR}  ${dim(h.going)}\n${BAR}`);
        return finish(BACK);
      } else return;
      render();
    });
  });
}

/* ---------- text ---------- */

export async function text(opts: {
  message: string;
  placeholder?: string;
  initial?: string;
  hint?: string;
  /** Hide what is typed (API keys). */
  secret?: boolean;
  /** Return an error message to refuse the value. */
  validate?: (v: string) => string | undefined;
  io?: IO;
  canGoBack?: boolean;
}): Promise<string | Back> {
  const io = opts.io ?? defaultIO();
  const shown = (v: string) => (opts.secret ? (v ? `${v.slice(0, 4)}${'•'.repeat(Math.max(0, Math.min(v.length - 4, 24)))}` : '') : v);
  if (!tty(io)) {
    for (;;) {
      io.output.write(`${ACTIVE}  ${bold(opts.message)}${opts.initial ? dim(` (${opts.initial})`) : ''}\n${BAR}  `);
      const l = await readLine(io);
      const v = (l ?? '').trim() || opts.initial || '';
      const err = opts.validate?.(v);
      if (!err || l === null) {
        io.output.write(`${BAR}  ${lilac(shown(v) || dim(h.empty))}\n${BAR}\n`);
        return v;
      }
      io.output.write(`${BAR}  ${red(err)}\n`);
    }
  }
  const frame = new Frame(io.output);
  return interactive<string | Back>(io, ({ key, finish }) => {
    let v = opts.initial ?? '';
    let error = '';
    const render = () => {
      const value = v ? shown(v) : dim(opts.placeholder ?? '');
      const caret = purple('▌');
      frame.draw(
        [
          `${error ? WARN : ACTIVE}  ${bold(opts.message)}`,
          ...(opts.hint ? [`${BAR}  ${dim(opts.hint)}`] : []),
          `${BAR}  ${purple('❯')} ${v ? value : ''}${caret}${v ? '' : value}`,
          `${BAR}  ${error ? red(error) : dim(`${h.ok}${opts.canGoBack ? ` · ${h.back}` : ''}`)}`
        ].join('\n')
      );
    };
    render();
    key((str, k) => {
      if (k.name === 'return' || k.name === 'enter') {
        const value = v.trim();
        const err = opts.validate?.(value);
        if (err) {
          error = err;
          return render();
        }
        frame.done(`${DONE}  ${opts.message}\n${BAR}  ${lilac(shown(value) || dim(h.empty))}\n${BAR}`);
        return finish(value);
      }
      if (k.name === 'escape' && opts.canGoBack) {
        frame.done(`${DONE}  ${dim(opts.message)}\n${BAR}  ${dim(h.going)}\n${BAR}`);
        return finish(BACK);
      }
      if (k.name === 'backspace') v = v.slice(0, -1);
      else if (k.ctrl && k.name === 'u') v = '';
      else if (k.ctrl && k.name === 'w') v = v.replace(/\S+\s*$/, '');
      else if (str && !k.ctrl && !k.meta && !/^[\x00-\x1f\x7f]$/.test(str)) v += str.replace(/[\r\n]+/g, '');
      else return;
      error = '';
      render();
    });
  });
}

/* ---------- confirm ---------- */

export async function confirm(opts: { message: string; initial?: boolean; io?: IO; canGoBack?: boolean; yes?: string; no?: string }) {
  return select<boolean>({
    message: opts.message,
    options: [
      { value: true, label: opts.yes ?? h.yes },
      { value: false, label: opts.no ?? h.no }
    ],
    initial: opts.initial ?? true,
    io: opts.io,
    canGoBack: opts.canGoBack
  });
}

/* ---------- spinner ---------- */

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function spinner(out: IO['output'] = process.stdout) {
  let timer: NodeJS.Timeout | null = null;
  let msg = '';
  let n = 0;
  const started = Date.now();
  const live = !!out.isTTY;
  const draw = () => {
    const secs = Math.floor((Date.now() - started) / 1000);
    out.write(`\r\x1b[2K${purple(FRAMES[n++ % FRAMES.length])}  ${msg}${secs >= 3 ? dim(` ${secs}s`) : ''}`);
  };
  return {
    start(text: string) {
      msg = text;
      if (!live) {
        out.write(`${purple('◒')}  ${text}\n`);
        return;
      }
      out.write(cursor.hide);
      draw();
      timer = setInterval(draw, 80);
    },
    update(text: string) {
      msg = text;
    },
    stop(text: string, ok: boolean | 'warn' = true) {
      if (timer) clearInterval(timer);
      timer = null;
      const icon = ok === 'warn' ? yellow('▲') : ok ? green('✔') : red('✖');
      out.write(`${live ? '\r\x1b[2K' : ''}${icon}  ${text}\n${live ? cursor.show : ''}`);
    }
  };
}

/** Text without colors, for tests. */
export const plain = strip;
