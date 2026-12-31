'use client';
// Staff work queue: one card per room. Tick answers off as they are done, let Helix draft the follow-ups, read the exact
// email, then send. Nothing reaches a writer without the Send press.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Panel, Chip, Empty } from '@/components/ui';
import type { Question, RoomQueue } from '@/lib/writers-questions';

type Row = RoomQueue & { writer: string | null };
type Draft = { q: string; help?: string; line?: number; why?: string };
const KIND = { answer: ['new', 'Your question answered'], own: ['pending', 'Their own words'], use: ['done', 'Use it'], keep: ['info', 'Leave as written'] } as const;

async function post<T>(body: unknown): Promise<T & { error?: string; ok_http: boolean }> {
  try {
    const res = await fetch('/api/writers/questions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return { ...j, ok_http: res.ok, error: j.error ?? (res.ok ? undefined : `Failed (error ${res.status}).`) };
  } catch { return { ok_http: false, error: 'Could not reach the server.' } as T & { error: string; ok_http: boolean }; }
}
const when = (at?: string) => (at && Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' : '');

function Room({ r, reload }: { r: Row; reload: () => Promise<void> }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [mail, setMail] = useState<{ to: string | null; subject: string; html: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const run = async (name: string, f: () => Promise<string | void>) => { setBusy(name); setMsg(''); const m = await f(); setBusy(''); if (m) setMsg(m); };
  const questions = drafts.filter((d) => d.q.trim()).map(({ q, help, line }) => ({ q, help, line }));
  const edit = (i: number, p: Partial<Draft>) => { setMail(null); setDrafts(drafts.map((d, k) => (k === i ? { ...d, ...p } : d))); };
  const handled = (keys: string[]) => run('handled', async () => { const x = await post({ roomId: r.roomId, action: 'handled', keys }); if (x.error) return x.error; await reload(); });

  return (
    <Panel title={<Link href={`/writers/${r.roomId}`}>{r.title}</Link>} sub={r.writer ? `Writer: ${r.writer}` : 'No writer on this room yet'}
      actions={<div className="row" style={{ gap: 6 }}>{r.ready.length ? <Chip kind="new">{r.ready.length} ready for us</Chip> : null}{r.waiting.length ? <Chip kind="pending">{r.waiting.length} asked, waiting</Chip> : null}{r.unanswered ? <Chip kind="info">{r.unanswered} not reached yet</Chip> : null}</div>}>
      <div style={{ display: 'grid', gap: 18 }}>
        {r.ready.length ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}><b>Ready for us</b><button className="btn small" disabled={!!busy} onClick={() => handled(r.ready.map((x) => x.key))}>{r.ready.length === 1 ? 'Mark done' : `Mark all ${r.ready.length} done`}</button></div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
              {r.ready.map((x) => (
                <li key={x.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 12, alignItems: 'start', borderTop: '1px solid var(--line, rgba(128,128,128,.25))', paddingTop: 8 }}>
                  <div style={{ display: 'grid', gap: 4 }}>
                    <span className="row" style={{ gap: 8, flexWrap: 'wrap' }}><Chip kind={KIND[x.kind][0]}>{KIND[x.kind][1]}</Chip><span className="muted">{x.topic}</span></span>
                    <span style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{x.means}</span>
                  </div>
                  <button className="btn small" disabled={!!busy} aria-label={`Mark done: ${x.topic}`} onClick={() => handled([x.key])}>Done</button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {r.waiting.length ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}><b>Waiting on the writer</b><button className="btn small" disabled={!!busy} onClick={() => run('remind', async () => { const x = await post<{ emailed?: boolean }>({ roomId: r.roomId, action: 'remind' }); await reload(); return x.error ?? 'Reminder sent.'; })}>Send reminder</button></div>
            {r.waiting.map((x: Question) => (
              <div key={x.id} className="row" style={{ justifyContent: 'space-between', gap: 12 }}>
                <span>{x.q} <span className="muted">{x.emailedAt ? `Emailed ${when(x.emailedAt)}` : 'In the room, not emailed'}</span></span>
                <button className="btn small" disabled={!!busy} onClick={() => run('withdraw', async () => { const y = await post({ roomId: r.roomId, action: 'withdraw', id: x.id }); if (y.error) return y.error; await reload(); })}>Withdraw</button>
              </div>
            ))}
          </div>
        ) : null}

        <div style={{ display: 'grid', gap: 10 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {r.ready.length ? <button className="btn small primary" disabled={!!busy} onClick={() => run('suggest', async () => {
              const x = await post<{ suggestions?: Draft[] }>({ roomId: r.roomId, action: 'suggest' });
              if (x.error) return x.error;
              if (!x.suggestions?.length) return 'Helix read every answer: nothing needs a follow-up.';
              setMail(null); setDrafts(x.suggestions);
            })}>{busy === 'suggest' ? 'Reading the answers…' : 'Draft follow-ups with Helix'}</button> : null}
            <button className="btn small" onClick={() => { setMail(null); setDrafts([...drafts, { q: '' }]); }}>Write a question</button>
          </div>
          {drafts.map((d, i) => (
            <div key={i} style={{ display: 'grid', gap: 6 }}>
              <label className="field"><span>Question {i + 1}</span><input className="input" maxLength={300} value={d.q} onChange={(e) => edit(i, { q: e.target.value })} /></label>
              <label className="field"><span>Help line (optional)</span><input className="input" maxLength={500} value={d.help ?? ''} onChange={(e) => edit(i, { help: e.target.value })} /></label>
              <span className="row" style={{ gap: 10 }}>{d.why ? <span className="muted">Why: {d.why}</span> : null}<button className="btn small" onClick={() => { setMail(null); setDrafts(drafts.filter((_, k) => k !== i)); }}>Remove</button></span>
            </div>
          ))}
          {questions.length ? <div><button className="btn small" disabled={!!busy} onClick={() => run('preview', async () => { const x = await post<{ to: string | null; subject: string; html: string }>({ roomId: r.roomId, action: 'preview', questions }); if (x.error) return x.error; setMail(x); })}>Preview the email</button></div> : null}
          {mail ? (
            <div style={{ display: 'grid', gap: 8 }}>
              <span>To <b>{mail.to ?? 'nobody yet'}</b> · Subject <b>{mail.subject}</b></span>
              <iframe title="Email preview" sandbox="" srcDoc={mail.html} style={{ width: '100%', height: 520, border: '1px solid rgba(128,128,128,.35)', borderRadius: 12, background: '#f6f4ef' }} />
              <div><button className="btn primary" disabled={!!busy || !mail.to} onClick={() => run('ask', async () => {
                const x = await post<{ asked?: number; emailed?: boolean }>({ roomId: r.roomId, action: 'ask', questions });
                if (x.ok_http) { setDrafts([]); setMail(null); await reload(); }
                return x.error ?? `Sent. ${x.asked} ${x.asked === 1 ? 'question is' : 'questions are'} in the room and in their inbox.`;
              })}>{busy === 'ask' ? 'Sending…' : `Send to ${mail.to}`}</button></div>
            </div>
          ) : null}
          {msg ? <p role="status" style={{ margin: 0 }}>{msg}</p> : null}
        </div>
      </div>
    </Panel>
  );
}

const count = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export function FollowUps() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');
  const reload = useCallback(async () => {
    try {
      const res = await fetch('/api/writers/questions?queue=1', { cache: 'no-store' });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setRows((j.rooms as Row[]).sort((a, b) => b.ready.length - a.ready.length || b.waiting.length - a.waiting.length)); setErr('');
    } catch { setErr('The queue could not be loaded. Refresh to try again.'); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  if (err) return <p role="alert">{err}</p>;
  if (!rows) return <p className="muted" role="status">Loading every room…</p>;
  const n = (f: (r: Row) => number) => rows.reduce((s, r) => s + f(r), 0);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <p className="muted" style={{ margin: 0 }}>{count(n((r) => r.ready.length), 'answer')} ready for us · {count(n((r) => r.waiting.length), 'question')} waiting on writers · {count(rows.length, 'room')}</p>
      {rows.length ? rows.map((r) => <Room key={r.roomId} r={r} reload={reload} />) : <Empty title="All clear">Every answer has been acted on and nothing is waiting.</Empty>}
    </div>
  );
}
