import { describe, expect, it } from 'vitest';
import { Agent } from './agent.js';
import type { OpenBearConfig } from './config.js';
import { InMemoryStore } from './memory/index.js';
import { MemoryChannel, ScriptedLLM } from './testing/fakes.js';
import { silentLogger } from './types.js';

const ALICE = '5511988887777@s.whatsapp.net';
const OWNER = '5511911112222';
const OWNER_JID = `${OWNER}@s.whatsapp.net`;

const baseConfig: OpenBearConfig = {
  name: 'Bia',
  persona: 'Friendly assistant for Barbearia do Leo.',
  knowledge: 'Open Monday to Saturday, 9am to 6pm. Haircut: R$ 50.',
  language: 'pt-BR',
  timezone: 'America/Sao_Paulo',
  model: { provider: 'openai', model: 'test-model' },
  owners: [OWNER],
  handoff: { keywords: ['atendente'] }
};

async function setup(script: ConstructorParameters<typeof ScriptedLLM>[0], config: Partial<OpenBearConfig> = {}) {
  const llm = new ScriptedLLM(script);
  const channel = new MemoryChannel();
  const store = new InMemoryStore();
  let t = Date.parse('2026-12-01T12:00:00Z');
  const agent = new Agent({ config: { ...baseConfig, ...config }, llm, store, channel, logger: silentLogger, now: () => t });
  await agent.start();
  return { agent, llm, channel, store, advance: (ms: number) => (t += ms) };
}

describe('Agent', () => {
  it('answers with the model text and keeps history', async () => {
    const { channel, store, llm } = await setup([{ text: 'Oi! Abrimos às 9h.', toolCalls: [] }]);
    await channel.push({ from: ALICE, text: 'Que horas vocês abrem?', name: 'Alice' });

    expect(channel.textsTo(ALICE)).toEqual(['Oi! Abrimos às 9h.']);
    const system = llm.requests[0].messages[0];
    expect(system.role).toBe('system');
    expect(system.content).toContain('You are Bia.');
    expect(system.content).toContain('Haircut: R$ 50.');
    expect(system.content).toContain('Name on WhatsApp: Alice');

    const saved = await store.get(ALICE);
    expect(saved.name).toBe('Alice');
    expect(saved.history.map(m => m.role)).toEqual(['user', 'assistant']);
  });

  it('sends options through the send_options tool and records them in history', async () => {
    const { channel, store, llm } = await setup([
      {
        text: '',
        toolCalls: [
          {
            id: 'c1',
            name: 'send_options',
            arguments: { text: 'Qual horário?', options: [{ id: '10h', title: '10:00' }, { id: '14h', title: '14:00' }] }
          }
        ]
      },
      { text: '', toolCalls: [] }
    ]);
    await channel.push({ from: ALICE, text: 'Quero marcar amanhã' });

    expect(channel.sent).toHaveLength(1);
    expect(channel.sent[0].message).toEqual({
      type: 'buttons',
      text: 'Qual horário?',
      buttons: [
        { id: '10h', title: '10:00', kind: 'reply' },
        { id: '14h', title: '14:00', kind: 'reply' }
      ]
    });
    // Tool result is fed back to the model on the second call.
    expect(llm.requests[1].messages.at(-1)).toMatchObject({ role: 'tool', toolCallId: 'c1' });
    const saved = await store.get(ALICE);
    expect(saved.history.at(-1)?.content).toContain('[sent buttons]');
    expect(saved.history.at(-1)?.content).toContain('10:00');
  });

  it('uses a list when there are more than 3 options', async () => {
    const options = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id.toUpperCase() }));
    const { channel } = await setup([
      { text: '', toolCalls: [{ id: 'c1', name: 'send_options', arguments: { text: 'Escolha', options, buttonText: 'Ver' } }] },
      { text: '', toolCalls: [] }
    ]);
    await channel.push({ from: ALICE, text: 'opções' });
    expect(channel.sent[0].message.type).toBe('list');
  });

  it('passes the picked option id to the model', async () => {
    const { channel, llm } = await setup([{ text: 'Fechado, 14h!', toolCalls: [] }]);
    await channel.push({ from: ALICE, text: '14:00', selectedId: '14h' });
    expect(llm.requests[0].messages.at(-1)?.content).toBe('14:00 [option id: 14h]');
  });

  it('remembers facts and puts them in the next prompt', async () => {
    const { channel, llm } = await setup([
      { text: '', toolCalls: [{ id: 'c1', name: 'remember', arguments: { fact: 'Prefere horários depois das 18h' } }] },
      { text: 'Anotado!', toolCalls: [] },
      { text: 'Oi de novo!', toolCalls: [] }
    ]);
    await channel.push({ from: ALICE, text: 'Só consigo depois das 18h' });
    await channel.push({ from: ALICE, text: 'Oi' });
    expect(llm.requests[2].messages[0].content).toContain('Prefere horários depois das 18h');
  });

  it('hands off to a human, alerts owners and stays quiet while paused', async () => {
    const { channel, llm, advance } = await setup([
      { text: '', toolCalls: [{ id: 'c1', name: 'handoff_to_human', arguments: { reason: 'Quer reembolso' } }] },
      { text: 'Vou chamar alguém da equipe!', toolCalls: [] },
      { text: 'Voltei!', toolCalls: [] }
    ]);
    await channel.push({ from: ALICE, text: 'Quero meu dinheiro de volta' });
    expect(channel.textsTo(OWNER_JID)[0]).toContain('Quer reembolso');
    expect(channel.textsTo(ALICE)).toEqual(['Vou chamar alguém da equipe!']);

    await channel.push({ from: ALICE, text: 'Alô?' });
    expect(channel.textsTo(ALICE)).toHaveLength(1);
    expect(llm.requests).toHaveLength(2);

    advance(121 * 60_000);
    await channel.push({ from: ALICE, text: 'Oi de novo' });
    expect(channel.textsTo(ALICE).at(-1)).toBe('Voltei!');
    // The message sent while paused is still in context.
    expect(llm.requests[2].messages.map(m => m.content)).toContain('Alô?');
  });

  it('hands off on a keyword without calling the model', async () => {
    const { channel, llm } = await setup([]);
    await channel.push({ from: ALICE, text: 'Quero falar com um ATENDENTE' });
    expect(llm.requests).toHaveLength(0);
    expect(channel.textsTo(ALICE)[0]).toContain('equipe');
    expect(channel.textsTo(OWNER_JID)[0]).toContain('asked for a human');
  });

  it('ignores owner commands on WhatsApp by default', async () => {
    const { channel, llm } = await setup([{ text: 'ok', toolCalls: [] }]);
    await channel.push({ from: OWNER_JID, text: '/pause 5511988887777 30' });
    expect(llm.requests).toHaveLength(1); // treated as a normal message
  });

  it('lets owners pause and resume a chat on WhatsApp when enabled', async () => {
    const { channel, llm, agent, store } = await setup([{ text: 'Oi Alice', toolCalls: [] }], { ownerCommandsOnWhatsApp: true });
    await channel.push({ from: ALICE, text: 'oi' });
    await channel.push({ from: OWNER_JID, text: '/pause 5511988887777 30' });
    expect(channel.textsTo(OWNER_JID).at(-1)).toContain('paused');
    expect(agent.isPaused(await store.get(ALICE))).toBe(true);

    await channel.push({ from: ALICE, text: 'tem alguém?' });
    expect(llm.requests).toHaveLength(1);

    await channel.push({ from: OWNER_JID, text: '/resume 5511988887777' });
    expect(agent.isPaused(await store.get(ALICE))).toBe(false);
  });

  it('sends the fallback message when the model fails', async () => {
    const { channel } = await setup([new Error('boom')]);
    await channel.push({ from: ALICE, text: 'oi' });
    expect(channel.textsTo(ALICE)[0]).toContain('probleminha');
  });

  it('ignores groups unless allowed', async () => {
    const { channel, llm } = await setup([{ text: 'x', toolCalls: [] }]);
    await channel.push({ from: '123@g.us', text: 'oi', isGroup: true });
    expect(llm.requests).toHaveLength(0);
  });

  it('processes messages from one contact in order', async () => {
    const order: string[] = [];
    const { channel } = await setup([
      req => {
        order.push(String(req.messages.at(-1)?.content));
        return { text: 'um', toolCalls: [] };
      },
      req => {
        order.push(String(req.messages.at(-1)?.content));
        return { text: 'dois', toolCalls: [] };
      }
    ]);
    await Promise.all([channel.push({ from: ALICE, text: 'primeira' }), channel.push({ from: ALICE, text: 'segunda' })]);
    expect(order).toEqual(['primeira', 'segunda']);
    expect(channel.textsTo(ALICE)).toEqual(['um', 'dois']);
  });

  it('stops tool loops after maxToolRounds', async () => {
    const loop = { text: '', toolCalls: [{ id: 'x', name: 'remember', arguments: { fact: 'a' } }] };
    const { channel, llm } = await setup([loop, loop, { text: 'final', toolCalls: [] }], { maxToolRounds: 2 });
    await channel.push({ from: ALICE, text: 'oi' });
    expect(llm.requests).toHaveLength(3);
    expect(llm.requests[2].tools).toBeUndefined();
    expect(channel.textsTo(ALICE)).toEqual(['final']);
  });

  it('runs plugins and custom tools', async () => {
    const seen: string[] = [];
    const { channel } = await setup(
      [
        { text: '', toolCalls: [{ id: 't', name: 'check_stock', arguments: { item: 'pomada' } }] },
        { text: 'Temos 3!', toolCalls: [] }
      ],
      {
        tools: [
          {
            name: 'check_stock',
            description: 'stock',
            parameters: { type: 'object', properties: { item: { type: 'string' } } },
            run: args => `3 units of ${String(args.item)}`
          }
        ],
        plugins: [{ name: 'spy', setup: a => void a.on('message.out', e => seen.push(e.message.type)) }]
      }
    );
    await channel.push({ from: ALICE, text: 'tem pomada?' });
    expect(channel.textsTo(ALICE)).toEqual(['Temos 3!']);
    expect(seen).toEqual(['text']);
  });

  it('stamps history with time and author, and applies config changes live', async () => {
    const { agent, channel, store, llm } = await setup([{ text: 'Abrimos às 9h', toolCalls: [] }, { text: 'Agora às 8h', toolCalls: [] }]);
    await channel.push({ from: ALICE, text: 'que horas?' });
    await agent.sendManual(ALICE, 'Aqui é o Leo');
    const h = (await store.get(ALICE)).history;
    expect(h.map(m => [m.role, m.by])).toEqual([
      ['user', undefined],
      ['assistant', 'bot'],
      ['assistant', 'human']
    ]);
    expect(h.every(m => typeof m.at === 'number')).toBe(true);

    agent.updateConfig({ knowledge: 'Abrimos às 8h.', rules: ['Seja breve'] });
    await channel.push({ from: ALICE, text: 'e amanhã?' });
    expect(llm.requests[1].messages[0].content).toContain('Abrimos às 8h.');
    expect(llm.requests[1].messages[0].content).toContain('1. Seja breve');
  });

  it('stays quiet but keeps messages when the bot is off', async () => {
    const { agent, channel, store, llm } = await setup([]);
    agent.enabled = false;
    await channel.push({ from: ALICE, text: 'oi' });
    expect(llm.requests).toHaveLength(0);
    expect((await store.get(ALICE)).history[0].content).toBe('oi');
  });
});

