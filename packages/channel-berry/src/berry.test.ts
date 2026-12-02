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
    expect(toInbound({ ...base, type: 'image', media: {}, from: 'a@s.whatsapp.net' } as IncomingMessage)?.text).toBe('[sent an image]');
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
      sendPresence: async (s: string, to: string) => void calls.push(['presence', s, to]),
      disconnect: async () => void calls.push(['disconnect'])
    };
    return { client: client as unknown as BerryLike, handlers, calls };
  }

  it('connects, forwards messages and sends every message type', async () => {
    const { client, handlers, calls } = fakeClient();
    const ch = new BerryChannel({ client });
    const got: unknown[] = [];
    await ch.start(async m => void got.push(m));
    expect(calls[0]).toEqual(['qr']);

    handlers['message.received']({ ...base, type: 'text', text: 'oi', from: 'a@s.whatsapp.net' });
    expect(got).toHaveLength(1);

    await ch.send('a@s.whatsapp.net', { type: 'text', text: 'olá' });
    await ch.send('a@s.whatsapp.net', { type: 'buttons', text: 'Qual?', buttons: [{ id: '1', title: 'Um' }] });
    await ch.send('a@s.whatsapp.net', { type: 'list', text: 'Lista', buttonText: 'Ver', sections: [{ title: 'S', rows: [{ id: 'r', title: 'R' }] }] });
    await ch.setTyping('a@s.whatsapp.net', true);
    expect(calls.slice(1).map(c => c[0])).toEqual(['text', 'buttons', 'list', 'presence']);
    expect(calls[2][2]).toEqual({ text: 'Qual?', footer: undefined, buttons: [{ id: '1', title: 'Um', kind: 'reply' }] });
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
});
