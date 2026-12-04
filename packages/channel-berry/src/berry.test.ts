import { describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'berryprotocol';
import { BerryChannel, toInbound, type BerryLike } from './index.js';

const base = { id: 'm1', to: 'me', timestamp: '2026-12-01T12:00:00.000Z', ack: 'delivered' as const };

describe('toInbound', () => {
  it('maps text messages', () => {
    const m = { ...base, type: 'text', text: 'oi', from: '5511@s.whatsapp.net' } as IncomingMessage;
    expect(toInbound(m)).toMatchObject({ id: 'm1', from: '5511@s.whatsapp.net', text: 'oi', isGroup: false });
  });

  it('answers LID chats whose sender field is empty', () => {
    // Real payload shape from WhatsApp in Dec 2026: from is "", the chat is a LID.
    const m = { ...base, type: 'text', text: 'olá', from: '', remoteJid: '270724774260751@lid', chatId: '270724774260751@lid' } as IncomingMessage;
    expect(toInbound(m)).toMatchObject({ from: '270724774260751@lid', text: 'olá', isGroup: false });
  });

  it('replies to the group, not the participant', () => {
    const m = { ...base, type: 'text', text: 'oi', from: '5511@s.whatsapp.net', remoteJid: '123@g.us' } as IncomingMessage;
    expect(toInbound(m)).toMatchObject({ from: '123@g.us', isGroup: true });
  });

  it('keeps the selected option id', () => {
    const m = { ...base, type: 'text', text: '14:00', selectedButtonId: '14h', from: 'a@s.whatsapp.net' } as IncomingMessage;
    expect(toInbound(m)).toMatchObject({ text: '14:00', selectedId: '14h' });
  });

  it('describes media, flags groups and ignores status and reactions', () => {
    expect(toInbound({ ...base, type: 'image', media: { mimetype: 'image/jpeg', caption: 'olha' }, from: 'a@s.whatsapp.net' } as IncomingMessage)).toMatchObject({
      text: 'olha',
      media: { kind: 'image', mimetype: 'image/jpeg' }
    });
    expect(toInbound({ ...base, type: 'audio', media: { mimetype: 'audio/ogg' }, from: 'a@s.whatsapp.net' } as IncomingMessage)).toMatchObject({ text: '', media: { kind: 'audio' } });
    expect(toInbound({ ...base, type: 'text', text: '[unsupported message]', from: 'a@s.whatsapp.net' } as IncomingMessage)).toBeNull();
    expect(toInbound({ ...base, type: 'text', text: 'x', from: '1@g.us' } as IncomingMessage)?.isGroup).toBe(true);
    expect(toInbound({ ...base, type: 'text', text: 'x', from: 'status@broadcast' } as IncomingMessage)).toBeNull();
    expect(toInbound({ ...base, type: 'reaction', emoji: '👍', targetMessageId: 'x', from: 'a@s.whatsapp.net' } as IncomingMessage)).toBeNull();
  });
});

describe('BerryChannel', () => {
  function fakeClient() {
    const handlers: Record<string, (p: unknown) => void> = {};
    const calls: [string, ...unknown[]][] = [];
    const client = {
      on(event: string, fn: (p: unknown) => void) {
        handlers[event] = fn;
        return client;
      },
      connectWithQr: async () => void calls.push(['qr']),
      connectWithPairingCode: async (n: string) => void calls.push(['pair', n]),
      sendText: async (to: string, text: string) => void calls.push(['text', to, text]),
      sendButtons: async (to: string, p: unknown) => void calls.push(['buttons', to, p]),
      sendList: async (to: string, p: unknown) => void calls.push(['list', to, p]),
      sendMessage: async (to: string, p: unknown) => void calls.push(['message', to, p]),
      sendCarousel: async (to: string, p: unknown) => void calls.push(['carousel', to, p]),
      sendImage: async (to: string, p: unknown) => void calls.push(['image', to, p]),
      sendAudio: async (to: string, p: unknown) => void calls.push(['audio', to, p]),
      sendDocument: async (to: string, p: unknown) => void calls.push(['document', to, p]),
      sendLocation: async (to: string, p: unknown) => void calls.push(['location', to, p]),
      sendPresence: async (s: string, to: string) => void calls.push(['presence', s, to]),
      disconnect: async () => void calls.push(['disconnect'])
    };
    return { client: client as unknown as BerryLike, handlers, calls };
  }

  it('sends audio files, voice notes and documents', async () => {
    const { client, calls } = fakeClient();
    const ch = new BerryChannel({ client });
    await ch.start(async () => undefined);

    // Audio files, voice notes (ptt) and documents.
    const { writeFile } = await import('node:fs/promises');
    const voicePath = `${process.env.TMPDIR ?? '/tmp'}/ob-voice-${process.pid}.ogg`;
    await writeFile(voicePath, Buffer.from('OggS'));
    calls.length = 0;
    await ch.send('a@s.whatsapp.net', { type: 'audio', url: 'https://x.test/a.mp3' });
    await ch.send('a@s.whatsapp.net', { type: 'audio', url: voicePath, voice: true });
    await ch.send('a@s.whatsapp.net', { type: 'document', url: 'https://x.test/c.pdf', fileName: 'c.pdf' });
    expect(calls.map(c => c[0])).toEqual(['audio', 'message', 'document']);
    expect(calls[1][2]).toMatchObject({ ptt: true, mimetype: 'audio/ogg; codecs=opus' });
  });

  it('connects, forwards messages and sends every message type', async () => {
    const { client, handlers, calls } = fakeClient();
    const ch = new BerryChannel({ client });
    const got: unknown[] = [];
    await ch.start(async m => void got.push(m));
    expect(calls[0]).toEqual(['qr']);

    handlers['message.received']({ ...base, type: 'text', text: 'oi', from: 'a@s.whatsapp.net' });
    await new Promise(r => setTimeout(r, 0));
    expect(got).toHaveLength(1);

    await ch.send('a@s.whatsapp.net', { type: 'text', text: 'olá' });
    await ch.send('a@s.whatsapp.net', { type: 'buttons', text: 'Qual?', buttons: [{ id: '1', title: 'Um' }] });
    await ch.send('a@s.whatsapp.net', { type: 'list', text: 'Lista', buttonText: 'Ver', sections: [{ title: 'S', rows: [{ id: 'r', title: 'R' }] }] });
    await ch.setTyping('a@s.whatsapp.net', true);
    expect(calls.slice(1).map(c => c[0])).toEqual(['text', 'buttons', 'message', 'presence']);
    // Lists go out as a native-flow single_select (the SDK's sendList drops the nodes WhatsApp needs).
    const list = (calls[3][2] as { interactiveMessage: { body: { text: string }; nativeFlowMessage: { buttons: { name: string; buttonParamsJson: string }[] } } }).interactiveMessage;
    expect(list.body.text).toBe('Lista');
    expect(list.nativeFlowMessage.buttons[0].name).toBe('single_select');
    expect(JSON.parse(list.nativeFlowMessage.buttons[0].buttonParamsJson)).toEqual({ title: 'Ver', sections: [{ title: 'S', rows: [{ id: 'r', title: 'R', description: '' }] }] });
    expect(calls[2][2]).toEqual({ text: 'Qual?', footer: undefined, buttons: [{ id: '1', title: 'Um', kind: 'quick_reply' }] });
    expect(ch.addressFor('5511')).toBe('5511@s.whatsapp.net');
  });

  it('uses the pairing code flow', async () => {
    const { client, calls } = fakeClient();
    await new BerryChannel({ client, authMethod: 'pairing_code', phoneNumber: '+55 11 99999-0000' }).start(async () => {});
    expect(calls[0]).toEqual(['pair', '5511999990000']);
  });

  it('requires a phone number for pairing codes', () => {
    expect(() => new BerryChannel({ authMethod: 'pairing_code' })).toThrow('phoneNumber');
  });

  it('maps link, copy, carousel, image and location messages', async () => {
    const { client, calls } = fakeClient();
    const ch = new BerryChannel({ client });
    await ch.start(async () => {});
    await ch.send('a@lid', {
      type: 'buttons',
      text: 'Pague',
      buttons: [
        { id: 'p', title: 'Copiar Pix', kind: 'copy', code: '000201' },
        { id: 'l', title: 'Site', kind: 'url', url: 'https://x.com' }
      ]
    });
    await ch.send('a@lid', { type: 'carousel', text: 'Bolos', cards: [{ title: 'A', body: 'R$ 1', imageUrl: 'https://x.com/a.jpg', buttons: [{ id: 'a', title: 'Quero' }] }] });
    await ch.send('a@lid', { type: 'carousel', text: 'Sem foto', cards: [{ title: 'B', body: 'R$ 2', buttons: [{ id: 'b', title: 'Quero' }] }] });
    await ch.send('a@lid', { type: 'image', url: 'https://x.com/m.png', caption: 'Menu' });
    await ch.send('a@lid', { type: 'location', latitude: 1, longitude: 2, name: 'Loja' });
    expect(calls.slice(1).map(c => c[0])).toEqual(['buttons', 'carousel', 'message', 'image', 'location']);
    expect((calls[1][2] as { buttons: unknown[] }).buttons).toEqual([
      { id: 'p', title: 'Copiar Pix', kind: 'copy_code', code: '000201' },
      { id: 'l', title: 'Site', kind: 'cta_url', url: 'https://x.com' }
    ]);
    expect(calls[2][2]).toMatchObject({ carouselCardType: 'image', cards: [{ image: { url: 'https://x.com/a.jpg' }, buttons: [{ id: 'a', kind: 'quick_reply' }] }] });
  });

  it('falls back to text when WhatsApp refuses an interactive message', async () => {
    const { client, calls } = fakeClient();
    (client as unknown as { sendButtons: () => Promise<void> }).sendButtons = async () => {
      throw new Error('not allowed');
    };
    const ch = new BerryChannel({ client });
    await ch.start(async () => {});
    await ch.send('a@lid', { type: 'buttons', text: 'Qual?', buttons: [{ id: '1', title: 'Um' }, { id: '2', title: 'Dois' }] });
    expect(calls.at(-1)).toEqual(['text', 'a@lid', 'Qual?\n\n*1.* Um\n*2.* Dois']);
  });

  it('downloads media through the BerryProtocol socket', async () => {
    const { client, handlers } = fakeClient();
    const upserts: ((u: unknown) => void)[] = [];
    const downloaded: unknown[] = [];
    Object.assign(client, {
      socket: {
        sock: { ev: { on: (_e: string, fn: (u: unknown) => void) => upserts.push(fn) } },
        downloadMedia: async (raw: unknown) => (downloaded.push(raw), Buffer.from('jpeg'))
      }
    });
    const got: { media?: { load?: () => Promise<Buffer> } }[] = [];
    const ch = new BerryChannel({ client });
    await ch.start(async m => void got.push(m));
    handlers['connection.open']({});
    const raw = { key: { id: 'm1' }, message: { imageMessage: { mediaKey: 'k' } } };
    handlers['message.received']({ ...base, type: 'image', media: { mimetype: 'image/jpeg' }, from: 'a@lid' });
    upserts[0]({ messages: [{ ...raw, pushName: 'Joana Prado' }] }); // raw event lands just after the normalized one
    await new Promise(r => setTimeout(r, 60));
    expect(got[0]).toMatchObject({ name: 'Joana Prado' });
    expect((await got[0].media!.load!()).toString()).toBe('jpeg');
    expect(downloaded).toHaveLength(1);
  });

  it('reads the profile photo URL, and hides errors when it is private', async () => {
    const { client, handlers } = fakeClient();
    const calls: string[] = [];
    Object.assign(client, {
      socket: {
        sock: {
          ev: { on: () => undefined },
          profilePictureUrl: async (jid: string) => {
            calls.push(jid);
            if (jid.startsWith('private')) throw new Error('not-authorized');
            return 'https://pps.whatsapp.net/v/photo.jpg';
          }
        }
      }
    });
    const ch = new BerryChannel({ client });
    await ch.start(async () => {});
    handlers['connection.open']({});
    expect(await ch.avatar('270724774260751@lid')).toBe('https://pps.whatsapp.net/v/photo.jpg');
    expect(await ch.avatar('private@lid')).toBeUndefined();
  });
});

