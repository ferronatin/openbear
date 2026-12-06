import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { bold, box, cardWidth, dim, gray, green, purple, width, wrapText, yellow } from './ansi.js';
import { bear } from './mascot.js';
import { BACK, BAR, Cancelled, closePrompts, confirm, line, promptLanguage, select, spinner, text, type Back } from './prompts.js';
import { GITIGNORE, PRESETS, renderConfig, renderEnv, renderKnowledge, renderPackage, type Answers, type Kind, type Lang, type Provider } from './templates.js';

export interface InstallOptions {
  dir?: string;
  yes?: boolean;
  skipInstall?: boolean;
  lang?: Lang;
  version: string;
  /** Version of @openbear/cli written to package.json. */
  cliVersion: string;
}

/** The words of the installer. Spanish speakers get the English screens and a Spanish agent. */
const T = {
  pt: {
    tagline: 'Seu atendente de IA no WhatsApp, open source.',
    intro: 'Vamos criar o seu agente. Leva uns 2 minutos.',
    dir: 'Em qual pasta criar o projeto?',
    dirHint: 'Uma pasta nova é criada se não existir.',
    dirFull: 'Essa pasta já tem um projeto OpenBear. Escolha outra.',
    business: 'Qual é o nome do seu negócio?',
    name: 'Como o atendente vai se chamar?',
    kind: 'Qual é o tipo do negócio?',
    kinds: { beauty: 'Barbearia, salão ou estética', food: 'Restaurante, lanchonete ou delivery', store: 'Loja ou e-commerce', health: 'Clínica ou consultório', other: 'Outro' } as Record<Kind, string>,
    kindHint: 'Só para montar o knowledge.md inicial.',
    ai: 'Qual IA vai responder os clientes?',
    ais: {
      chatgpt: ['ChatGPT', 'entra com a sua conta, sem chave de API'],
      anthropic: ['Claude (Anthropic)', 'chave de API'],
      openai: ['OpenAI', 'chave de API'],
      openrouter: ['OpenRouter', 'centenas de modelos com uma chave'],
      ollama: ['Ollama', 'roda no seu computador, grátis e offline']
    } as Record<Provider, [string, string]>,
    recommended: 'recomendado',
    unofficial: 'O login do ChatGPT não é oficial: a OpenAI pode mudar isso sem aviso.',
    key: (k: string) => `Cole a sua ${k}`,
    keyHint: (url?: string) => `Fica só no arquivo .env.${url ? ` Crie em ${url}` : ''}`,
    keyEmpty: 'Cole a chave (ou deixe para depois com Esc e volte).',
    later: 'Deixar para depois',
    model: 'Qual modelo?',
    modelEmpty: 'Escreva o nome do modelo.',
    owner: 'Seu WhatsApp (opcional)',
    ownerHint: 'Só números, com DDI e DDD (ex.: 5511999999999). Você recebe um aviso quando um cliente pedir um humano.',
    ownerBad: 'Use só números, com DDI (ex.: 5511999999999).',
    groq: 'Chave da Groq para entender áudios (opcional)',
    groqHint: 'Grátis em console.groq.com. Sem ela, o atendente pede para o cliente escrever.',
    summary: 'Resumo',
    rows: ['Pasta', 'Negócio', 'Atendente', 'Tipo', 'IA', 'Seu WhatsApp', 'Áudios'],
    on: 'sim',
    off: 'não',
    none: '—',
    go: 'Tudo certo? Criar o projeto?',
    create: 'Criar',
    change: 'Mudar alguma coisa',
    cancel: 'Cancelar',
    files: 'Criando os arquivos',
    filesDone: (n: number) => `${n} arquivos criados`,
    deps: (pm: string) => `Instalando as dependências com ${pm}`,
    depsDone: 'Dependências instaladas',
    depsFail: 'Não deu para instalar as dependências. Rode o install na pasta depois.',
    login: 'Entrar na sua conta do ChatGPT agora?',
    loginYes: 'Entrar agora',
    loginNo: 'Depois',
    done: 'Pronto! O seu agente está criado.',
    next: 'Próximos passos',
    steps: (cd: string, chatgpt: boolean, loggedIn: boolean, pm: string, installed: boolean) =>
      [
        cd && `cd ${cd}`,
        !installed && `${pm} install`,
        chatgpt && !loggedIn && 'npx openbear login     # entra no ChatGPT',
        'edite o knowledge.md   # as informações do seu negócio',
        `${pm} run chat           # conversa com ele no terminal`,
        `${pm} start              # conecta no WhatsApp (QR code)`
      ].filter(Boolean) as string[],
    what: 'O que fazer agora?',
    chat: 'Conversar com o atendente aqui no terminal',
    whatsapp: 'Conectar o WhatsApp (mostra o QR code)',
    exit: 'Sair',
    bye: 'Até mais! 🐻',
    cancelled: 'Instalação cancelada. Nada foi alterado.',
    knowledgeTip: 'Dica: o atendente só responde com o que está no knowledge.md. Preencha antes de ligar no WhatsApp.'
  },
  en: {
    tagline: 'Your open source AI agent for WhatsApp.',
    intro: 'Let’s create your agent. It takes about 2 minutes.',
    dir: 'Where should the project go?',
    dirHint: 'A new folder is created if it doesn’t exist.',
    dirFull: 'That folder already has an OpenBear project. Pick another one.',
    business: 'What’s the name of your business?',
    name: 'What should the assistant be called?',
    kind: 'What kind of business is it?',
    kinds: { beauty: 'Barbershop, salon or spa', food: 'Restaurant or delivery', store: 'Store or e-commerce', health: 'Clinic or practice', other: 'Something else' } as Record<Kind, string>,
    kindHint: 'Only used to shape the first knowledge.md.',
    ai: 'Which AI answers your customers?',
    ais: {
      chatgpt: ['ChatGPT', 'sign in with your account, no API key'],
      anthropic: ['Claude (Anthropic)', 'API key'],
      openai: ['OpenAI', 'API key'],
      openrouter: ['OpenRouter', 'hundreds of models with one key'],
      ollama: ['Ollama', 'runs on your computer, free and offline']
    } as Record<Provider, [string, string]>,
    recommended: 'recommended',
    unofficial: 'The ChatGPT login is unofficial: OpenAI may change it without notice.',
    key: (k: string) => `Paste your ${k}`,
    keyHint: (url?: string) => `It only goes into .env.${url ? ` Create one at ${url}` : ''}`,
    keyEmpty: 'Paste the key (or press Esc and leave it for later).',
    later: 'Leave it for later',
    model: 'Which model?',
    modelEmpty: 'Type the model name.',
    owner: 'Your WhatsApp (optional)',
    ownerHint: 'Digits with country code (e.g. 15551234567). You get an alert when a customer asks for a human.',
    ownerBad: 'Digits only, with the country code (e.g. 15551234567).',
    groq: 'Groq key to understand voice notes (optional)',
    groqHint: 'Free at console.groq.com. Without it, the assistant asks customers to type.',
    summary: 'Summary',
    rows: ['Folder', 'Business', 'Assistant', 'Kind', 'AI', 'Your WhatsApp', 'Voice notes'],
    on: 'yes',
    off: 'no',
    none: '—',
    go: 'All good? Create the project?',
    create: 'Create',
    change: 'Change something',
    cancel: 'Cancel',
    files: 'Creating the files',
    filesDone: (n: number) => `${n} files created`,
    deps: (pm: string) => `Installing dependencies with ${pm}`,
    depsDone: 'Dependencies installed',
    depsFail: 'Could not install the dependencies. Run install in the folder later.',
    login: 'Sign in to your ChatGPT account now?',
    loginYes: 'Sign in now',
    loginNo: 'Later',
    done: 'Done! Your agent is ready.',
    next: 'Next steps',
    steps: (cd: string, chatgpt: boolean, loggedIn: boolean, pm: string, installed: boolean) =>
      [
        cd && `cd ${cd}`,
        !installed && `${pm} install`,
        chatgpt && !loggedIn && 'npx openbear login     # sign in to ChatGPT',
        'edit knowledge.md      # your business info',
        `${pm} run chat           # talk to it in the terminal`,
        `${pm} start              # connect WhatsApp (QR code)`
      ].filter(Boolean) as string[],
    what: 'What now?',
    chat: 'Talk to the assistant here in the terminal',
    whatsapp: 'Connect WhatsApp (shows the QR code)',
    exit: 'Exit',
    bye: 'See you! 🐻',
    cancelled: 'Setup cancelled. Nothing was changed.',
    knowledgeTip: 'Tip: the assistant only answers from knowledge.md. Fill it in before going live on WhatsApp.'
  }
};
type Words = (typeof T)['pt'];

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

/** The welcome card: the bear on the left, the words on the right. The bear blinks once. */
async function welcome(version: string, tagline: string, intro: string) {
  const out = process.stdout;
  const card = (mood: 'idle' | 'blink') => {
    const art = bear(mood);
    const words = ['', `${bold(purple('OpenBear'))} ${dim(`v${version}`)}`, tagline, '', dim(intro), ''];
    return box(
      art.map((a, i) => `${a}   ${words[i] ?? ''}`),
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

function run(cmd: string, args: string[], cwd: string, inherit = false): Promise<{ code: number; tail: string }> {
  return new Promise(done => {
    const win = process.platform === 'win32';
    const p = spawn(cmd, args, { cwd, stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'], shell: win, env: { ...process.env, FORCE_COLOR: inherit ? process.env.FORCE_COLOR : '0' } });
    let tail = '';
    const keep = (d: Buffer) => (tail = (tail + d.toString()).slice(-2000));
    p.stdout?.on('data', keep);
    p.stderr?.on('data', keep);
    p.on('error', e => done({ code: 1, tail: e.message }));
    p.on('close', code => done({ code: code ?? 1, tail }));
  });
}

type Step = (a: Answers) => Promise<void | Back>;

export async function install(opts: InstallOptions) {
  const pm = packageManager();
  try {
    const first = (opts.lang ?? guessLang()) === 'pt' ? T.pt : T.en;
    promptLanguage(opts.lang ?? guessLang());
    await welcome(opts.version, first.tagline, first.intro);
    const a: Answers = {
      dir: opts.dir ?? '',
      lang: opts.lang ?? guessLang(),
      business: '',
      name: '',
      kind: 'other',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
      provider: 'chatgpt',
      model: '',
      apiKey: '',
      owner: '',
      groqKey: ''
    };
    const t = (): Words => (a.lang === 'pt' ? T.pt : (T.en as unknown as Words));

    if (opts.yes) {
      a.dir ||= 'meu-openbear';
      a.business = a.lang === 'pt' ? 'Minha Loja' : 'My Store';
      a.name = 'Bia';
    } else {
      const steps: Step[] = [
        async a => {
          const v = await select<Lang>({
            message: 'Idioma · Language · Idioma',
            options: [
              { value: 'pt', label: 'Português (Brasil)' },
              { value: 'en', label: 'English' },
              { value: 'es', label: 'Español', hint: 'agent in Spanish, setup in English' }
            ],
            initial: a.lang
          });
          if (v !== BACK) a.lang = v;
          promptLanguage(a.lang);
        },
        async a => {
          if (opts.dir) return;
          const v = await text({
            message: t().dir,
            hint: t().dirHint,
            initial: a.dir || (a.lang === 'pt' ? 'meu-openbear' : 'my-openbear'),
            validate: v => (!v ? t().dirHint : existsSync(join(resolve(v), 'openbear.config.ts')) ? t().dirFull : undefined),
            canGoBack: true
          });
          if (v === BACK) return BACK;
          a.dir = v;
        },
        async a => {
          const v = await text({ message: t().business, initial: a.business || undefined, placeholder: a.lang === 'pt' ? 'Barbearia do Léo' : 'Leo’s Barbershop', validate: v => (v ? undefined : t().business), canGoBack: true });
          if (v === BACK) return BACK;
          a.business = v;
        },
        async a => {
          const v = await text({ message: t().name, initial: a.name || 'Bia', canGoBack: true, validate: v => (v ? undefined : t().name) });
          if (v === BACK) return BACK;
          a.name = v;
        },
        async a => {
          const v = await select<Kind>({ message: t().kind, options: (Object.keys(t().kinds) as Kind[]).map(k => ({ value: k, label: t().kinds[k] })), initial: a.kind, canGoBack: true });
          if (v === BACK) return BACK;
          a.kind = v;
        },
        async a => {
          const v = await select<Provider>({
            message: t().ai,
            options: (Object.keys(t().ais) as Provider[]).map(p => ({ value: p, label: t().ais[p][0], hint: t().ais[p][1], ...(p === 'chatgpt' ? { badge: t().recommended } : {}) })),
            initial: a.provider,
            canGoBack: true
          });
          if (v === BACK) return BACK;
          if (v !== a.provider) {
            a.apiKey = '';
            a.model = PRESETS[v].model;
          }
          a.provider = v;
          if (v === 'chatgpt') {
            line(yellow(`▲ ${t().unofficial}`));
            line();
          }
        },
        async a => {
          const p = PRESETS[a.provider];
          if (!p.envKey) return;
          const v = await text({ message: t().key(p.envKey), hint: t().keyHint(p.keyUrl), initial: a.apiKey || undefined, secret: true, canGoBack: true });
          if (v === BACK) return BACK;
          a.apiKey = v;
        },
        async a => {
          if (a.provider === 'chatgpt') return;
          const placeholder = a.provider === 'openrouter' ? 'openai/gpt-5-mini' : a.provider === 'openai' ? 'gpt-5-mini' : '';
          const v = await text({ message: t().model, initial: a.model || PRESETS[a.provider].model || undefined, placeholder, canGoBack: true, validate: v => (v ? undefined : t().modelEmpty) });
          if (v === BACK) return BACK;
          a.model = v;
        },
        async a => {
          const v = await text({
            message: t().owner,
            hint: t().ownerHint,
            initial: a.owner || undefined,
            placeholder: a.lang === 'pt' ? '5511999999999' : '15551234567',
            canGoBack: true,
            validate: v => (!v || /^\+?[\d\s()-]{10,20}$/.test(v) ? undefined : t().ownerBad)
          });
          if (v === BACK) return BACK;
          a.owner = v.replace(/\D/g, '');
        },
        async a => {
          if (a.provider === 'openai') return; // OpenAI keys transcribe audio already.
          const v = await text({ message: t().groq, hint: t().groqHint, initial: a.groqKey || undefined, secret: true, canGoBack: true });
          if (v === BACK) return BACK;
          a.groqKey = v;
        },
        async a => {
          const w = t();
          const rows: [string, string][] = [
            [w.rows[0], relative(process.cwd(), resolve(a.dir)) || '.'],
            [w.rows[1], a.business],
            [w.rows[2], a.name],
            [w.rows[3], w.kinds[a.kind]],
            [w.rows[4], `${w.ais[a.provider][0]}${a.model ? dim(` · ${a.model}`) : ''}${PRESETS[a.provider].envKey ? (a.apiKey ? green(' · 🔑') : yellow(` · ${w.later.toLowerCase()}`)) : ''}`],
            [w.rows[5], a.owner || w.none],
            [w.rows[6], a.provider === 'openai' || a.groqKey ? w.on : w.off]
          ];
          const label = Math.max(...rows.map(r => width(r[0])));
          process.stdout.write(
            `${box(
              [bold(w.summary), '', ...rows.map(([k, v]) => `${gray(k.padEnd(label))}  ${v}`)],
              { color: gray, minWidth: 44 }
            )
              .split('\n')
              .map(l => `${BAR}  ${l}`)
              .join('\n')}\n${BAR}\n`
          );
          const v = await select<'go' | 'change' | 'cancel'>({
            message: w.go,
            options: [
              { value: 'go', label: w.create },
              { value: 'change', label: w.change },
              { value: 'cancel', label: w.cancel }
            ],
            canGoBack: true
          });
          if (v === BACK || v === 'change') return BACK;
          if (v === 'cancel') throw new Cancelled();
        }
      ];
      // Esc goes back one step (skipping steps that had nothing to ask).
      const asked: number[] = [];
      for (let i = 0; i < steps.length; ) {
        const r = await steps[i](a);
        if (r === BACK) {
          i = asked.pop() ?? 0;
          continue;
        }
        asked.push(i);
        i++;
      }
    }
    closePrompts();
    await create(a, opts, pm);
  } catch (error) {
    closePrompts();
    if (error instanceof Cancelled) {
      process.stdout.write(`\n${gray('└')}  ${dim(guessLang() === 'pt' ? T.pt.cancelled : T.en.cancelled)}\n\n`);
      process.exitCode = 130;
      return;
    }
    throw error;
  }
}

async function create(a: Answers, opts: InstallOptions, pm: ReturnType<typeof packageManager>) {
  const w = a.lang === 'pt' ? T.pt : (T.en as unknown as Words);
  const root = resolve(a.dir);
  const s = spinner();

  s.start(w.files);
  await mkdir(root, { recursive: true });
  const written: string[] = [];
  const put = async (name: string, content: string, keep = false) => {
    if (keep && existsSync(join(root, name))) return;
    await writeFile(join(root, name), content);
    written.push(name);
  };
  await put('openbear.config.ts', renderConfig(a));
  await put('knowledge.md', renderKnowledge(a), true);
  await put('.env', renderEnv(a), true);
  await put('package.json', renderPackage(a, opts.cliVersion), true);
  const gi = join(root, '.gitignore');
  const giText = existsSync(gi) ? await readFile(gi, 'utf8') : '';
  const need = GITIGNORE.filter(l => !giText.split(/\r?\n/).includes(l));
  if (need.length) await put('.gitignore', `${giText}${giText && !giText.endsWith('\n') ? '\n' : ''}${need.join('\n')}\n`);
  await sleep(250);
  s.stop(`${w.filesDone(written.length)} ${dim(written.join(' · '))}`);

  let installed = false;
  if (!opts.skipInstall) {
    const d = spinner();
    d.start(w.deps(pm));
    const r = await run(pm, ['install'], root);
    installed = r.code === 0;
    if (installed) d.stop(w.depsDone);
    else {
      d.stop(w.depsFail, false);
      process.stdout.write(`${dim(r.tail.trim().split('\n').slice(-6).join('\n'))}\n`);
    }
  }

  let loggedIn = false;
  if (a.provider === 'chatgpt' && installed && !opts.yes && process.stdin.isTTY) {
    process.stdout.write(`${BAR}\n`);
    const v = await confirm({ message: w.login, yes: w.loginYes, no: w.loginNo });
    closePrompts();
    if (v === true) {
      process.stdout.write('\n');
      loggedIn = (await run('npx', ['--no-install', 'openbear', 'login'], root, true)).code === 0;
      process.stdout.write('\n');
    }
  }

  // The happy bear and the next steps.
  const cd = relative(process.cwd(), root);
  const art = bear('happy');
  const words = ['', bold(green(w.done)), '', `${bold(w.next)}:`];
  const steps = w.steps(cd && cd !== '.' ? (cd.includes(' ') ? `"${cd}"` : cd) : '', a.provider === 'chatgpt', loggedIn, pm, installed);
  process.stdout.write(
    `\n${box(
      [
        ...art.map((l, i) => `${l}   ${words[i] ?? ''}`),
        '',
        ...steps.map(st => {
          const [cmd, comment] = st.split(/\s+#\s+/);
          return `${purple('›')} ${bold(cmd.trimEnd().padEnd(24))}${comment ? dim(`# ${comment}`) : ''}`;
        }),
        '',
        ...wrapText(w.knowledgeTip, cardWidth() - 2).map(l => dim(l))
      ],
      { minWidth: Math.min(58, cardWidth()) }
    )}\n\n`
  );

  if (!installed || opts.yes || !process.stdin.isTTY) return;
  const next = await select<'chat' | 'start' | 'exit'>({
    message: w.what,
    options: [
      { value: 'chat', label: w.chat, hint: `${pm} run chat` },
      { value: 'start', label: w.whatsapp, hint: `${pm} start` },
      { value: 'exit', label: w.exit }
    ]
  });
  closePrompts();
  if (next === 'chat' || next === 'start') {
    process.stdout.write('\n');
    await run(pm, next === 'chat' ? ['run', 'chat'] : ['start'], root, true);
  } else process.stdout.write(`${gray('└')}  ${w.bye}\n\n`);
}

/** Used by tests: the files a run would write, without prompts. */
export async function writeProject(a: Answers, cliVersion: string) {
  const root = resolve(a.dir);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'openbear.config.ts'), renderConfig(a));
  await writeFile(join(root, 'knowledge.md'), renderKnowledge(a));
  await writeFile(join(root, '.env'), renderEnv(a));
  await writeFile(join(root, 'package.json'), renderPackage(a, cliVersion));
  return readdir(root);
}
