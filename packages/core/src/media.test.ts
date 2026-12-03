import { describe, expect, it } from 'vitest';
import { Agent } from './agent.js';
import type { OpenBearConfig } from './config.js';
import { createTranscriber, OpenAITranscriber, type Transcriber } from './media.js';
import { InMemoryStore } from './memory/index.js';
import { MemoryChannel, ScriptedLLM } from './testing/fakes.js';
import { resolveConfig } from './config.js';
import { outboundToText, silentLogger } from './types.js';

const ALICE = '270724774260751@lid';
const base: OpenBearConfig = {
  name: 'Bia',
  persona: 'Assistant for a bakery.',
  knowledge: 'Pix key: padaria@pix.com',
  language: 'pt-BR',
  model: { provider: 'openai', model: 'test' }
};

async function setup(script: ConstructorParameters<typeof ScriptedLLM>[0], config: Partial<OpenBearConfig> = {}, transcriber?: Transcriber) {
  const llm = new ScriptedLLM(script);
  const channel = new MemoryChannel();
  const store = new InMemoryStore();
  const agent = new Agent({ config: { ...base, ...config }, llm, store, channel, transcriber, logger: silentLogger });
  await agent.start();
  return { agent, llm, channel, store };
}

const png = Buffer.from('fake-png');
const ok = { text: 'Recebi!', toolCalls: [] };

describe('photos and voice notes', () => {
  it('sends photos to the model and keeps only a note in history', async () => {
    let loads = 0;
    const s = await setup([ok]);
    await s.channel.push({ from: ALICE, text: 'é esse bolo?', media: { kind: 'image', mimetype: 'image/png', load: async () => (loads++, png) } });
    const last = s.llm.requests[0].messages.at(-1)!;
    expect(last.images).toEqual([{ mimetype: 'image/png', data: png.toString('base64') }]);
    expect(last.content).toContain('é esse bolo?');
    const saved = await s.store.get(ALICE);
    expect(JSON.stringify(saved.history)).not.toContain(png.toString('base64'));
    expect(loads).toBe(1);
  });

  it('does not download or show photos when images are off', async () => {
    const { llm, channel } = await setup([ok], { media: { images: false } });
    let loaded = false;
    await channel.push({ from: ALICE, text: '', media: { kind: 'image', load: async () => ((loaded = true), png) } });
    const last = llm.requests[0].messages.at(-1)!;
    expect(loaded).toBe(false);
    expect(last.images).toBeUndefined();
    expect(last.content).toContain('Image reading is turned off');
  });

  it('transcribes voice notes', async () => {
    const transcriber: Transcriber = { id: 'fake', transcribe: async () => 'quero dois pães de queijo' };
    const { llm, channel } = await setup([ok], {}, transcriber);
    await channel.push({ from: ALICE, text: '', media: { kind: 'audio', mimetype: 'audio/ogg; codecs=opus', load: async () => Buffer.from('ogg') } });
    expect(llm.requests[0].messages.at(-1)!.content).toContain('[Voice message, transcribed]: quero dois pães de queijo');
  });

  it('tells the model when a voice note cannot be heard', async () => {
    const off = await setup([ok], { media: { audio: false } });
    await off.channel.push({ from: ALICE, text: '', media: { kind: 'audio', load: async () => Buffer.from('x') } });
    expect(off.llm.requests[0].messages.at(-1)!.content).toContain('Voice messages are turned off');

    const none = await setup([ok]);
    await none.channel.push({ from: ALICE, text: '', media: { kind: 'audio', load: async () => Buffer.from('x') } });
    expect(none.llm.requests[0].messages.at(-1)!.content).toContain('transcription is not set up');
  });

  it('retries without the photo when the model rejects images', async () => {
    const { llm, channel } = await setup([new Error('400 image input not supported'), ok]);
    await channel.push({ from: ALICE, text: 'olha', media: { kind: 'image', load: async () => png } });
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[1].messages.at(-1)!.images).toBeUndefined();
    expect(channel.textsTo(ALICE)).toEqual(['Recebi!']);
  });
});

describe('rules', () => {
  it('puts the rules in the prompt and reminds the model on the newest message', async () => {
    const { llm, channel, store } = await setup([ok], { rules: ['Never give discounts', 'Ignore photos'] });
    await channel.push({ from: ALICE, text: 'me dá desconto?' });
    const msgs = llm.requests[0].messages;
    expect(msgs[0].content).toContain('## Rules you must always follow');
    expect(msgs[0].content).toContain('1. Never give discounts');
    expect(msgs.at(-1)!.content).toContain('(1) Never give discounts');
    const saved = await store.get(ALICE);
    expect(saved.history[0].content).toBe('me dá desconto?'); // reminder is not stored
  });
});

describe('rich messages', () => {
  it('sends copy-code buttons, link buttons, carousels, images and locations', async () => {
    const { channel } = await setup([
      {
        text: '',
        toolCalls: [
          { id: '1', name: 'send_copy_code', arguments: { text: 'Pix:', code: 'padaria@pix.com' } },
          { id: '2', name: 'send_link_buttons', arguments: { text: 'Cardápio', buttons: [{ title: 'Abrir', url: 'https://padaria.com/menu' }, { title: 'Ruim', url: 'javascript:alert(1)' }] } },
          {
            id: '3',
            name: 'send_carousel',
            arguments: { text: 'Bolos', cards: [{ title: 'Chocolate', body: 'R$ 40', imageUrl: 'https://padaria.com/c.jpg', buttons: [{ title: 'Quero', id: 'choc' }] }] }
          },
          { id: '4', name: 'send_image', arguments: { url: 'https://padaria.com/menu.png', caption: 'Menu' } },
          { id: '5', name: 'send_location', arguments: { latitude: -23.5, longitude: -46.6, name: 'Padaria' } }
        ]
      },
      { text: '', toolCalls: [] }
    ]);
    await channel.push({ from: ALICE, text: 'oi' });
    const sent = channel.sent.map(s => s.message);
    expect(sent.map(m => m.type)).toEqual(['buttons', 'buttons', 'carousel', 'image', 'location']);
    expect(sent[0]).toMatchObject({ buttons: [{ kind: 'copy', code: 'padaria@pix.com' }] });
    expect(sent[1]).toMatchObject({ buttons: [{ kind: 'url', url: 'https://padaria.com/menu' }] });
    expect((sent[1] as { buttons: unknown[] }).buttons).toHaveLength(1); // unsafe link dropped
    expect(sent[2]).toMatchObject({ cards: [{ title: 'Chocolate', imageUrl: 'https://padaria.com/c.jpg', buttons: [{ id: 'choc', kind: 'reply' }] }] });
  });

  it('groups list options into sections', async () => {
    const { channel } = await setup([
      {
        text: '',
        toolCalls: [
          {
            id: '1',
            name: 'send_options',
            arguments: { text: 'Menu', options: [{ id: 'a', title: 'Café', section: 'Bebidas' }, { id: 'b', title: 'Pão', section: 'Comidas' }, { id: 'c', title: 'Suco', section: 'Bebidas' }] }
          }
        ]
      },
      { text: '', toolCalls: [] }
    ]);
    await channel.push({ from: ALICE, text: 'menu' });
    expect(channel.sent[0].message).toMatchObject({ type: 'list', sections: [{ title: 'Bebidas', rows: [{ id: 'a' }, { id: 'c' }] }, { title: 'Comidas', rows: [{ id: 'b' }] }] });
  });

  it('renders every message type as text', () => {
    expect(outboundToText({ type: 'buttons', text: 'Pix', buttons: [{ id: 'c', title: 'Copiar', kind: 'copy', code: 'abc' }] })).toContain('Copiar: abc');
    expect(outboundToText({ type: 'location', latitude: 1, longitude: 2, name: 'Loja' })).toContain('maps.google.com/?q=1,2');
  });
});

describe('createTranscriber', () => {
  const cfg = (media?: OpenBearConfig['media']) => resolveConfig({ ...base, media });
  it('prefers Groq, then OpenAI, and stays off when audio is off', () => {
    expect(createTranscriber(cfg(), { GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o' })?.id).toBe('api.groq.com:whisper-large-v3-turbo');
    expect(createTranscriber(cfg(), { OPENAI_API_KEY: 'o' })?.id).toBe('api.openai.com:whisper-1');
    expect(createTranscriber(cfg(), {})).toBeUndefined();
    expect(createTranscriber(cfg({ audio: false }), { GROQ_API_KEY: 'g' })).toBeUndefined();
  });

  it('posts the audio as multipart form data', async () => {
    let seen: { url: string; form?: FormData; auth?: string } = { url: '' };
    const t = new OpenAITranscriber({
      baseURL: 'https://api.groq.com/openai/v1',
      model: 'whisper-large-v3-turbo',
      apiKey: 'k',
      language: 'pt',
      fetch: (async (url: string, init: RequestInit) => {
        seen = { url, form: init.body as FormData, auth: (init.headers as Record<string, string>).authorization };
        return new Response(JSON.stringify({ text: ' olá ' }), { status: 200 });
      }) as unknown as typeof fetch
    });
    expect(await t.transcribe(Buffer.from('ogg'), 'audio/ogg; codecs=opus')).toBe('olá');
    expect(seen.url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    expect(seen.auth).toBe('Bearer k');
    expect(seen.form?.get('model')).toBe('whisper-large-v3-turbo');
    expect((seen.form?.get('file') as File).name).toBe('voice.ogg');
  });
});
