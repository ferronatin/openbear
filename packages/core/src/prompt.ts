import type { ResolvedConfig } from './config.js';
import type { ContactState } from './memory/index.js';

export function formatNow(timezone?: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short'
    }).format(now);
  } catch {
    return now.toISOString();
  }
}

export function buildSystemPrompt(config: ResolvedConfig, contact: ContactState, now = new Date()): string {
  const parts: string[] = [];
  parts.push(`You are ${config.name}. ${config.persona.trim()}`);
  parts.push(
    [
      'You talk to customers on WhatsApp on behalf of this business.',
      'How to reply:',
      '- Keep it short and natural, like a person texting: usually one to three short paragraphs.',
      '- Use WhatsApp formatting only (*bold*, _italic_, simple lists). No Markdown headings, tables or links in brackets.',
      '- Only state facts that are in the business information below. Never invent prices, hours, stock or availability. If you do not know, say you will check, or hand the chat to a human.',
      `- Reply in the customer's language${config.language ? `; if unclear, use ${config.language}` : ''}.`,
      '- When the customer has to pick between options, use the send_options tool instead of listing them in text.',
      '- Save useful long-term details about the customer with the remember tool.',
      '- If the customer asks for a person, is upset, or needs something you cannot do, use handoff_to_human.'
    ].join('\n')
  );
  if (config.knowledge?.trim()) parts.push(`## Business information\n${config.knowledge.trim()}`);

  const about: string[] = [];
  if (contact.name) about.push(`- Name on WhatsApp: ${contact.name}`);
  for (const f of contact.facts) about.push(`- ${f}`);
  if (about.length) parts.push(`## What you know about this customer\n${about.join('\n')}`);

  parts.push(`Current date and time: ${formatNow(config.timezone, now)}.`);
  return parts.join('\n\n');
}
