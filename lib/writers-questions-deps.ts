// The real I/O behind /api/writers/questions (server only).
import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { sendEmail } from '@/lib/email';
import { realDeps } from '@/lib/writers-deps';
import { loadAccess, loadManifest, readState } from '@/lib/writers';
import { accountDeps } from '@/lib/writers-accounts-deps';
import { DIRECT_MODEL } from '@/lib/writers-direction';
import { QUESTIONS_KEY, SUGGEST_RULES, SUGGEST_SCHEMA, openQuestions, readQuestions } from '@/lib/writers-questions';
import type { QDeps } from '@/lib/writers-questions-handlers';

const corrections: QDeps['corrections'] = async (roomId) => {
  const c = await readState<unknown>(roomId, 'corrections');
  return c && typeof c === 'object' && !Array.isArray(c) ? (c as Awaited<ReturnType<QDeps['corrections']>>) : {};
};
async function firstName(emails: string[], accounts: Awaited<ReturnType<typeof accountDeps.listAccounts>>): Promise<string | null> {
  const a = accounts.find((x) => x.emails.some((e) => emails.includes(e.toLowerCase())));
  for (const p of a?.projects ?? []) if (p.roomId) {
    const w = await readState<{ name?: unknown }>(p.roomId, 'writer');
    if (typeof w?.name === 'string' && w.name.trim()) return w.name.trim().split(/\s+/)[0].slice(0, 40);
  }
  return null;
}

export const questionsDeps: QDeps = {
  viewer: realDeps.viewer, canEdit: realDeps.canEdit!, manifest: (id) => loadManifest(id), corrections,
  read: (roomId) => realDeps.readStateTagged<unknown>(roomId, QUESTIONS_KEY),
  write: (roomId, d, etag) => realDeps.writeStateIf(roomId, QUESTIONS_KEY, d, etag),
  // the writer is whoever the room was given to: an access.json grant, or the account whose released project it is
  writer: async (roomId) => {
    const [access, accounts] = await Promise.all([loadAccess(), accountDeps.listAccounts()]);
    const granted = access.rooms.find((r) => r.roomId === roomId)?.emails.map((e) => e.toLowerCase()) ?? [];
    const own = accounts.find((a) => a.projects.some((p) => p.roomId === roomId && p.releasedAt));
    const emails = granted.length ? granted : own?.emails.map((e) => e.toLowerCase()) ?? [];
    return emails[0] ? { email: emails[0], firstName: await firstName(emails, accounts) } : null;
  },
  rooms: async () => {
    const [access, accounts] = await Promise.all([loadAccess(), accountDeps.listAccounts()]);
    return [...new Set([...access.rooms.filter((r) => r.emails.length).map((r) => r.roomId), ...accounts.flatMap((a) => a.projects).filter((p) => p.releasedAt && p.roomId).map((p) => p.roomId as string)])];
  },
  send: async (to, mail) => { const r = await sendEmail({ to, ...mail }); return r.ok ? { ok: true } : r; },
  answered: async (to, x) => {
    const lines = x.items.map((i) => `${i.q}\n${i.answer}`), esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    await sendEmail({ to, subject: `Answers are in: ${x.title}`.replace(/[\r\n]+/g, ' '), text: `${lines.join('\n\n')}\n\nOpen the work queue: ${x.url}`,
      html: `<div style="font:15px/1.6 Arial,sans-serif;color:#121419">${x.items.map((i) => `<p><b>${esc(i.q)}</b><br>${esc(i.answer)}</p>`).join('')}<p><a href="${x.url}">Open the work queue</a></p></div>` });
  },
  suggest: async (input) => {
    const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
    const msg = await new Anthropic({ apiKey, maxRetries: 1, timeout: 50_000 }).beta.messages.stream({
      model: DIRECT_MODEL, max_tokens: 8000, system: SUGGEST_RULES, messages: [{ role: 'user', content: input }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SUGGEST_SCHEMA as unknown as { [k: string]: unknown } } },
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    }, { signal: AbortSignal.timeout(55_000) }).finalMessage();
    if (msg.stop_reason !== 'end_turn') throw new Error(`stopped: ${msg.stop_reason}`);
    return JSON.parse(msg.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
  },
};

/** How many questions are waiting on the writer in a room (shelf badge). */
export async function openCount(roomId: string): Promise<number> {
  return openQuestions(readQuestions(await readState<unknown>(roomId, QUESTIONS_KEY).catch(() => null))).length;
}
