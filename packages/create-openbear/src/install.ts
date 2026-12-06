import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { bold, box, cardWidth, dim, gray, green, purple, red, wrapText, yellow } from './ansi.js';
import { bear } from './mascot.js';
import { BACK, Cancelled, closePrompts, line, promptLanguage, select, spinner, text } from './prompts.js';
import { composeFile, nodePackage, type Lang } from './templates.js';

export interface InstallOptions {
  dir?: string;
  /** Skip the questions: Docker when it's there, Node otherwise. */
  yes?: boolean;
  lang?: Lang;
  port?: number;
  /** Write the files but don't start anything (tests, CI). */
  dryRun?: boolean;
  version: string;
  /** Version of @openbear/cli used by the Node install. */
  cliVersion: string;
}

type Method = 'docker' | 'node' | 'server';

const T = {
  pt: {
    tagline: 'Seu atendente de IA no WhatsApp, open source.',
    intro: 'Eu instalo e abro o painel. O resto você faz no navegador.',
    how: 'Como você quer rodar o OpenBear?',
    docker: ['Docker', 'mais simples de manter e atualizar'],
    node: ['Node.js, sem Docker', 'roda direto neste computador'],
    server: ['Num servidor (VPS)', 'mostra o comando de 1 linha, com HTTPS'],
    recommended: 'recomendado',
    noDocker: 'O Docker não está instalado (ou não está aberto). Instale o Docker Desktop em docker.com, abra e rode de novo, ou escolha Node.js.',
    dockerOff: 'O Docker está instalado, mas não está rodando. Abra o Docker Desktop e tente de novo.',
    folder: 'Em qual pasta instalar?',
    folderHint: 'Ficam aqui a configuração e os dados (conversas, sessão do WhatsApp).',
    port: 'Em qual porta o painel vai abrir?',
    portBusy: (p: number) => `A porta ${p} já está em uso. Escolha outra.`,
    portBad: 'Use um número entre 1024 e 65535.',
    writing: 'Criando os arquivos',
    written: (where: string) => `Arquivos em ${where}`,
    pulling: 'Baixando a imagem do OpenBear (a primeira vez demora um pouco)',
    pulled: 'Imagem pronta',
    starting: 'Iniciando o OpenBear',
    started: 'OpenBear rodando',
    installing: (pm: string) => `Instalando com ${pm}`,
    installed: 'Instalado',
    failed: 'Não deu certo:',
    waiting: 'Esperando o painel responder',
    ready: 'O painel está no ar!',
    open: 'Abra no navegador:',
    opened: 'Abri o painel no seu navegador.',
    next: 'No painel: crie a senha, escolha a IA e leia o QR code do WhatsApp.',
    dockerCmds: ['docker compose logs -f   # ver os logs', 'docker compose pull && docker compose up -d   # atualizar', 'docker compose down   # parar'],
    nodeKeep: 'Deixe esta janela aberta: fechar desliga o atendente. Ctrl+C para parar.',
    nodeLater: (cd: string, pm: string) => [cd && `cd ${cd}`, `${pm} start   # liga de novo depois`].filter(Boolean) as string[],
    serverTitle: 'No servidor (Ubuntu/Debian), rode:',
    serverNotes: ['Instala o Docker se faltar, sobe o OpenBear e, com um domínio, o HTTPS.', 'No fim aparece o endereço do painel.'],
    cancelled: 'Instalação cancelada. Nada foi alterado.'
  },
  en: {
    tagline: 'Your open source AI agent for WhatsApp.',
    intro: 'I install it and open the panel. You do the rest in the browser.',
    how: 'How do you want to run OpenBear?',
    docker: ['Docker', 'easiest to keep running and update'],
    node: ['Node.js, no Docker', 'runs right on this computer'],
    server: ['On a server (VPS)', 'shows the one-line command, with HTTPS'],
    recommended: 'recommended',
    noDocker: 'Docker isn’t installed (or isn’t open). Install Docker Desktop from docker.com, open it and run this again, or pick Node.js.',
    dockerOff: 'Docker is installed but not running. Open Docker Desktop and try again.',
    folder: 'Which folder should it go in?',
    folderHint: 'The config and the data (chats, WhatsApp session) live here.',
    port: 'Which port should the panel use?',
    portBusy: (p: number) => `Port ${p} is already in use. Pick another one.`,
    portBad: 'Use a number between 1024 and 65535.',
    writing: 'Creating the files',
    written: (where: string) => `Files in ${where}`,
    pulling: 'Downloading the OpenBear image (the first time takes a bit)',
    pulled: 'Image ready',
    starting: 'Starting OpenBear',
    started: 'OpenBear is running',
    installing: (pm: string) => `Installing with ${pm}`,
    installed: 'Installed',
    failed: 'It didn’t work:',
    waiting: 'Waiting for the panel',
    ready: 'The panel is up!',
    open: 'Open it in your browser:',
    opened: 'I opened the panel in your browser.',
    next: 'In the panel: create the password, pick the AI and scan the WhatsApp QR code.',
    dockerCmds: ['docker compose logs -f   # see the logs', 'docker compose pull && docker compose up -d   # update', 'docker compose down   # stop'],
    nodeKeep: 'Keep this window open: closing it stops the assistant. Ctrl+C to stop.',
    nodeLater: (cd: string, pm: string) => [cd && `cd ${cd}`, `${pm} start   # start it again later`].filter(Boolean) as string[],
    serverTitle: 'On the server (Ubuntu/Debian), run:',
    serverNotes: ['Installs Docker if needed, starts OpenBear and, with a domain, HTTPS.', 'The panel address shows up at the end.'],
    cancelled: 'Setup cancelled. Nothing was changed.'
  }
};
type Words = (typeof T)['pt'];

export const INSTALL_SH = 'curl -fsSL https://raw.githubusercontent.com/ferronatin/openbear/main/install.sh | sudo bash';

/** npm, pnpm, yarn or bun: whichever ran the installer. */
export function packageManager(agent = process.env.npm_config_user_agent ?? ''): 'npm' | 'pnpm' | 'yarn' | 'bun' {
  const name = agent.split('/')[0];
  return name === 'pnpm' || name === 'yarn' || name === 'bun' ? name : 'npm';
}

function guessLang(): Lang {
  const loc = (process.env.LANG ?? process.env.LC_ALL ?? Intl.DateTimeFormat().resolvedOptions().locale ?? '').toLowerCase();
  return loc.startsWith('pt') ? 'pt' : loc.startsWith('es') ? 'es' : 'en';
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function run(cmd: string, args: string[], cwd: string, inherit = false): Promise<{ code: number; out: string }> {
  return new Promise(done => {
    const p = spawn(cmd, args, { cwd, stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32', env: inherit ? process.env : { ...process.env, FORCE_COLOR: '0' } });
    let out = '';
    const keep = (d: Buffer) => (out = (out + d.toString()).slice(-3000));
    p.stdout?.on('data', keep);
    p.stderr?.on('data', keep);
    p.on('error', e => done({ code: 127, out: e.message }));
    p.on('close', code => done({ code: code ?? 1, out }));
  });
}

/** Is Docker there, and is its engine running? */
export async function dockerState(): Promise<'ok' | 'missing' | 'stopped'> {
  const v = await run('docker', ['compose', 'version'], process.cwd());
  if (v.code !== 0) return 'missing';
  const info = await run('docker', ['info', '--format', '{{.ServerVersion}}'], process.cwd());
  return info.code === 0 ? 'ok' : 'stopped';
}

export function portFree(port: number): Promise<boolean> {
  return new Promise(done => {
    const s = createServer();
    s.once('error', () => done(false));
    s.listen(port, '0.0.0.0', () => s.close(() => done(true)));
  });
}

export function openBrowser(url: string) {
  const [bin, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(bin, args, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => undefined).unref();
    return true;
  } catch {
    return false;
  }
}

async function waitHealthy(url: string, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch {
      // not up yet
    }
    await sleep(1000);
  }
  return false;
}

/** The welcome card: the bear on the left, the words on the right. The bear blinks once. */
async function welcome(version: string, w: Words) {
  const out = process.stdout;
  const card = (mood: 'idle' | 'blink') => {
    const words = ['', `${bold(purple('OpenBear'))} ${dim(`v${version}`)}`, w.tagline, '', dim(w.intro), ''];
    return box(
      bear(mood).map((a, i) => `${a}   ${words[i] ?? ''}`),
      { minWidth: Math.min(58, cardWidth()) }
    );
  };
  out.write(`\n${card('idle')}\n\n`);
  if (!out.isTTY) return;
  const rows = card('idle').split('\n').length + 1;
  for (const mood of ['blink', 'idle'] as const) {
    await sleep(mood === 'blink' ? 700 : 140);
    out.write(`\x1b[${rows}A\r${card(mood)}\n\n`);
  }
}

const cmdLine = (st: string) => {
  const [cmd, comment] = st.split(/\s+#\s+/);
  return `${purple('›')} ${bold(cmd.trimEnd())}${comment ? `  ${dim(`# ${comment}`)}` : ''}`;
};

function finalCard(w: Words, lines: string[], footer: string[] = []) {
  const words = ['', bold(green(w.ready)), '', ...wrapText(w.next, Math.max(24, cardWidth() - 24))];
  process.stdout.write(
    `\n${box([...bear('happy').map((l, i) => `${l}   ${words[i] ?? ''}`), '', ...lines, ...(footer.length ? ['', ...footer] : [])], { minWidth: Math.min(58, cardWidth()) })}\n\n`
  );
}

function showServer(w: Words) {
  process.stdout.write(`\n${box([bold(w.serverTitle), '', `${purple('›')} ${bold(INSTALL_SH)}`, '', ...w.serverNotes.map(n => dim(n))], { minWidth: Math.min(58, cardWidth()) })}\n\n`);
}

function failWith(s: ReturnType<typeof spinner>, w: Words, out: string) {
  s.stop(w.failed, false);
  process.stdout.write(`${red(out.trim().split('\n').slice(-8).join('\n'))}\n\n`);
  process.exitCode = 1;
}

function shortPath(dir: string) {
  const rel = relative(process.cwd(), dir);
  return !rel ? '.' : rel.startsWith('..') ? dir.replace(homedir(), '~') : rel;
}
const quoted = (p: string) => (p.includes(' ') ? `"${p}"` : p);

/** Asks how to run OpenBear, installs it and opens the panel (where everything else is set up). */
export async function install(opts: InstallOptions) {
  let lang: Lang = opts.lang ?? guessLang();
  const w = (): Words => (lang === 'pt' ? T.pt : (T.en as unknown as Words));
  promptLanguage(lang);
  try {
    await welcome(opts.version, w());
    const docker = await dockerState();
    let method = (docker === 'ok' ? 'docker' : 'node') as Method;
    let dir = opts.dir ?? '';
    let port = opts.port ?? 3000;

    if (!opts.yes) {
      // Each step returns 'back' (Esc), 'again' (ask the same thing again) or nothing (go on).
      type R = 'back' | 'again' | void;
      const steps: (() => Promise<R>)[] = [
        async () => {
          if (opts.lang) return;
          const v = await select<Lang>({
            message: 'Idioma · Language · Idioma',
            options: [
              { value: 'pt', label: 'Português (Brasil)' },
              { value: 'en', label: 'English' },
              { value: 'es', label: 'Español', hint: 'setup in English' }
            ],
            initial: lang
          });
          if (v !== BACK) lang = v;
          promptLanguage(lang);
        },
        async () => {
          const ww = w();
          const v = await select<Method>({
            message: ww.how,
            options: [
              { value: 'docker', label: ww.docker[0], hint: docker === 'ok' ? ww.docker[1] : yellow(docker === 'stopped' ? ww.dockerOff : ww.noDocker.split('.')[0]), badge: ww.recommended },
              { value: 'node', label: ww.node[0], hint: ww.node[1] },
              { value: 'server', label: ww.server[0], hint: ww.server[1] }
            ],
            initial: method,
            canGoBack: !opts.lang
          });
          if (v === BACK) return 'back';
          if (v === 'docker' && docker !== 'ok') {
            line(yellow(`▲ ${docker === 'missing' ? ww.noDocker : ww.dockerOff}`));
            line();
            return 'again';
          }
          method = v;
        },
        async () => {
          if (method === 'server') return;
          const v = await text({ message: w().folder, hint: w().folderHint, initial: dir || join(homedir(), 'openbear'), canGoBack: true, validate: v => (v ? undefined : w().folderHint) });
          if (v === BACK) return 'back';
          dir = v;
        },
        async () => {
          if (method === 'server') return;
          const v = await text({
            message: w().port,
            initial: String(port),
            canGoBack: true,
            validate: v => {
              const n = Number(v);
              return Number.isInteger(n) && n >= 1024 && n <= 65535 ? undefined : w().portBad;
            }
          });
          if (v === BACK) return 'back';
          port = Number(v);
          if (!(await portFree(port))) {
            line(yellow(`▲ ${w().portBusy(port)}`));
            line();
            return 'again';
          }
        }
      ];
      const asked: number[] = [];
      for (let i = 0; i < steps.length; ) {
        const r = await steps[i]();
        if (r === 'back') i = asked.pop() ?? 0;
        else if (r !== 'again') {
          asked.push(i);
          i++;
        }
      }
    }
    closePrompts();
    dir = resolve(dir || join(homedir(), 'openbear'));
    if (method === 'server') return showServer(w());
    if (method === 'docker') return await viaDocker(dir, port, w(), opts);
    return await viaNode(dir, port, w(), opts);
  } catch (error) {
    closePrompts();
    if (error instanceof Cancelled) {
      process.stdout.write(`\n${gray('└')}  ${dim(w().cancelled)}\n\n`);
      process.exitCode = 130;
      return;
    }
    throw error;
  }
}

async function viaDocker(dir: string, port: number, w: Words, opts: InstallOptions) {
  const s = spinner();
  s.start(w.writing);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'docker-compose.yml'), composeFile(port, Intl.DateTimeFormat().resolvedOptions().timeZone));
  s.stop(w.written(shortPath(dir)));
  if (opts.dryRun) return;

  const p = spinner();
  p.start(w.pulling);
  const pull = await run('docker', ['compose', 'pull', '-q'], dir);
  if (pull.code !== 0) return failWith(p, w, pull.out);
  p.stop(w.pulled);

  const up = spinner();
  up.start(w.starting);
  const r = await run('docker', ['compose', 'up', '-d'], dir);
  if (r.code !== 0) return failWith(up, w, r.out);
  up.stop(w.started);

  const url = `http://localhost:${port}`;
  const h = spinner();
  h.start(w.waiting);
  const ok = await waitHealthy(url);
  h.stop(ok ? w.ready : w.waiting, ok ? true : 'warn');
  const opened = ok && openBrowser(url);
  finalCard(w, [`${w.open} ${bold(purple(url))}`, ...(opened ? [dim(w.opened)] : [])], [cmdLine(`cd ${quoted(shortPath(dir))}`), ...w.dockerCmds.map(cmdLine)]);
}

async function viaNode(dir: string, port: number, w: Words, opts: InstallOptions) {
  const pm = packageManager();
  const s = spinner();
  s.start(w.writing);
  await mkdir(dir, { recursive: true });
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) await writeFile(pkgPath, nodePackage(opts.cliVersion, port));
  else {
    // An existing folder: only make sure the start script and the dependency are there.
    const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
    pkg.scripts = { ...pkg.scripts, start: `openbear serve --port ${port} --data ./data` };
    pkg.dependencies = { ...pkg.dependencies, '@openbear/cli': `^${opts.cliVersion}` };
    await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  }
  if (!existsSync(join(dir, '.gitignore'))) await writeFile(join(dir, '.gitignore'), 'node_modules/\ndata/\n');
  s.stop(w.written(shortPath(dir)));
  if (opts.dryRun) return;

  const i = spinner();
  i.start(w.installing(pm));
  const r = await run(pm, ['install'], dir);
  if (r.code !== 0) return failWith(i, w, r.out);
  i.stop(w.installed);

  const url = `http://localhost:${port}`;
  const cd = shortPath(dir);
  finalCard(w, [`${w.open} ${bold(purple(url))}`, ...wrapText(w.nodeKeep, cardWidth() - 2).map(l => dim(l))], w.nodeLater(cd !== '.' ? quoted(cd) : '', pm).map(cmdLine));
  // Opens the browser once the panel answers; the server keeps running in this window.
  void waitHealthy(url, 60_000).then(ok => ok && openBrowser(url));
  await run(pm, ['start'], dir, true);
}
