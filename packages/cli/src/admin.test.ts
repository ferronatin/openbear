import { describe, expect, it } from 'vitest';
import { Agent, InMemoryStore, silentLogger } from '@openbear/core';
import { MemoryChannel, ScriptedLLM } from '../../core/src/testing/fakes.js';
import { AdminConsole } from './admin.js';

async function setup() {
  const channel = new MemoryChannel();
  const store = new InMemoryStore();
  const agent = new Agent({
    config: { name: 'Bia', persona: 'x', model: { provider: 'openai', model: 'm' } },
    llm: new ScriptedLLM([{ text: 'oi!', toolCalls: [] }, { text: 'oi de novo', toolCalls: [] }]),
    store,
    channel: channel as never,
    logger: silentLogger
  });
  await agent.start();
  const out: string[] = [];
  let quit = false;
  const admin = new AdminConsole(agent, () => (quit = true), l => out.push(l.replace(/\x1b\[[0-9;]*m/g, '')));
  return { agent, channel, store, admin, out, quit: () => quit };
}

describe('AdminConsole', () => {
  it('lists chats, pauses, sends as the team and resumes', async () => {
    const { channel, admin, out, agent } = await setup();
    await channel.push({ from: '270724774260751@lid', text: 'olá', name: 'Joana' });

    await admin.run('/chats');
    expect(out.join('\n')).toContain('1. Joana (270724774260751)');

    await admin.run('/pause 1 15');
    expect(agent.isPaused((await agent.contacts())[0])).toBe(true);

    await admin.run('/send joana Oi Joana, aqui é a equipe!');
    expect(channel.textsTo('270724774260751@lid').at(-1)).toBe('Oi Joana, aqui é a equipe!');

    await admin.run('/resume 2707247');
    expect(agent.isPaused((await agent.contacts())[0])).toBe(false);

    await admin.run('/history 1');
    expect(out.at(-1)).toContain('→ Oi Joana, aqui é a equipe!');
  });

  it('explains mistakes and quits', async () => {
    const { admin, out, quit } = await setup();
    await expect(admin.run('/pause')).rejects.toThrow('Usage');
    await expect(admin.run('/resume 99')).rejects.toThrow('No chat matches');
    await admin.run('hello');
    expect(out.at(-1)).toContain('Commands start with /');
    await admin.run('/status');
    expect(out.at(-1)).toContain('voice notes: on, but no transcription service');
    await admin.run('/sair');
    expect(quit()).toBe(true);
  });
});
