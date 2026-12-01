import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChatMessage } from '../llm/types.js';
import type { ContactId } from '../types.js';

/** Everything OpenBear remembers about one contact. */
export interface ContactState {
  id: ContactId;
  name?: string;
  /** Recent conversation, user and assistant turns only, oldest first. */
  history: ChatMessage[];
  /** Durable facts the agent chose to remember (name, preferences, past orders...). */
  facts: string[];
  /** While set and in the future, the bot stays quiet and a human handles the chat. */
  pausedUntil?: number;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryStore {
  get(id: ContactId): Promise<ContactState>;
  save(state: ContactState): Promise<void>;
  list(): Promise<ContactState[]>;
}

export function emptyContact(id: ContactId, now = Date.now()): ContactState {
  return { id, history: [], facts: [], createdAt: now, updatedAt: now };
}

/** In-memory store, for tests and the terminal chat. */
export class InMemoryStore implements MemoryStore {
  private readonly map = new Map<ContactId, ContactState>();
  async get(id: ContactId) {
    const found = this.map.get(id);
    return found ? structuredClone(found) : emptyContact(id);
  }
  async save(state: ContactState) {
    this.map.set(state.id, structuredClone(state));
  }
  async list() {
    return [...this.map.values()].map(s => structuredClone(s));
  }
}

const fileName = (id: ContactId) => `${id.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`;

/** One JSON file per contact under `dir`. Writes are atomic (temp file + rename). */
export class FileStore implements MemoryStore {
  private ready?: Promise<void>;
  constructor(private readonly dir: string) {}

  private ensure() {
    this.ready ??= mkdir(this.dir, { recursive: true }).then(() => undefined);
    return this.ready;
  }

  async get(id: ContactId): Promise<ContactState> {
    await this.ensure();
    try {
      const raw = await readFile(join(this.dir, fileName(id)), 'utf8');
      const parsed = JSON.parse(raw) as ContactState;
      return { ...emptyContact(id), ...parsed, id };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return emptyContact(id);
      throw err;
    }
  }

  async save(state: ContactState): Promise<void> {
    await this.ensure();
    const target = join(this.dir, fileName(state.id));
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
    await rename(tmp, target);
  }

  async list(): Promise<ContactState[]> {
    await this.ensure();
    const files = (await readdir(this.dir)).filter(f => f.endsWith('.json'));
    const out: ContactState[] = [];
    for (const f of files) {
      try {
        out.push(JSON.parse(await readFile(join(this.dir, f), 'utf8')));
      } catch {
        /* skip unreadable file */
      }
    }
    return out;
  }
}
