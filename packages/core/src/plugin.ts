import type { Agent } from './agent.js';

/** Plugins extend the agent: add tools, listen to events, add channels. OpenBear Pro ships as one. */
export interface Plugin {
  name: string;
  setup(agent: Agent): void | Promise<void>;
}

export function definePlugin(plugin: Plugin): Plugin {
  return plugin;
}
