import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileStore, emptyContact } from './index.js';

describe('FileStore', () => {
  it('saves, loads and lists contacts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openbear-'));
    const store = new FileStore(join(dir, 'contacts'));
    const id = '5511988887777@s.whatsapp.net';

    expect((await store.get(id)).history).toEqual([]);
    const c = emptyContact(id);
    c.name = 'Alice';
    c.facts.push('likes fades');
    c.history.push({ role: 'user', content: 'oi' });
    await store.save(c);

    const again = await store.get(id);
    expect(again).toMatchObject({ id, name: 'Alice', facts: ['likes fades'] });
    expect(await store.list()).toHaveLength(1);
    expect(await readdir(join(dir, 'contacts'))).toEqual(['5511988887777_s.whatsapp.net.json']);
  });
});
