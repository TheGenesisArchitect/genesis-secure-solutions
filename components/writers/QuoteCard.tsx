'use client';
// The quote at upload: price and promised time from the same engine staff see (/api/writers/quote), never a guess.
// Pages are counted from the file in the browser when it can be (PDF page objects, or text length for Fountain /
// Final Draft), otherwise a typical length for the format; the writer can correct both numbers. The exact quote is
// confirmed once the script is read. While the pilot is free the price shows with "covered by the pilot", $0 due.
import { useEffect, useState } from 'react';
import type { ProjectFormat } from '@/lib/writers-accounts';
import { etaLabel } from '@/lib/writers-quote';

export type QuoteChoice = { pages: number; roles: number; narration: boolean; priority: boolean };
type WriterQuote = { plan_label: string; unit: string; price_cents: number; due_cents: number; covered_by_pilot: boolean; eta_minutes: number | null; stages: { id: string; label: string; minutes: number }[] };

const TYPICAL: Record<ProjectFormat, { pages: number; roles: number }> = { feature: { pages: 110, roles: 30 }, pilot: { pages: 55, roles: 18 }, 'stage play': { pages: 90, roles: 14 } };
const dollars = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;

/** Best-effort page count from the file itself (no upload, nothing leaves the browser). null = can't tell. */
export async function countPages(file: File): Promise<number | null> {
  try {
    const name = file.name.toLowerCase();
    if (name.endsWith('.pdf')) {
      const text = new TextDecoder('latin1').decode(await file.slice(0, Math.min(file.size, 40 * 1024 * 1024)).arrayBuffer());
      const n = (text.match(/\/Type\s*\/Page(?!s)\b/g) ?? []).length;
      return n >= 1 && n <= 400 ? n : null;
    }
    if (name.endsWith('.fountain') || name.endsWith('.fdx')) {
      const text = await file.text();
      const lines = (name.endsWith('.fdx') ? text.replace(/<[^>]+>/g, '\n') : text).split(/\n/).filter((l) => l.trim()).length;
      return Math.max(1, Math.min(400, Math.round(lines / 32)));
    }
  } catch { /* fall back to the typical length */ }
  return null;
}

export function QuoteCard({ format, file, onChange }: { format: ProjectFormat | ''; file: File | null; onChange: (c: QuoteChoice) => void }) {
  const typ = TYPICAL[format || 'feature'];
  const [pages, setPages] = useState(typ.pages);
  const [roles, setRoles] = useState(typ.roles);
  const [counted, setCounted] = useState(false);
  const [q, setQ] = useState<WriterQuote | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => { if (!counted) { setPages(typ.pages); } setRoles(typ.roles); }, [format]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    if (!file) { setCounted(false); return; }
    countPages(file).then((n) => { if (live && n) { setPages(n); setCounted(true); } });
    return () => { live = false; };
  }, [file]);
  useEffect(() => {
    onChange({ pages, roles, narration: true, priority: false });
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch('/api/writers/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal, body: JSON.stringify({ pages, roles, format: format || 'feature', plan: 'entry' }) })
        .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((j: { quote: WriterQuote }) => { setQ(j.quote); setFailed(false); })
        .catch((e) => { if (e?.name !== 'AbortError') setFailed(true); });
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [pages, roles, format]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="wr-quote" aria-live="polite" aria-label="Your quote">
      <div className="wr-quote-head">
        <span className="wr-quote-label">Your room</span>
        {q ? (
          <span className="wr-quote-price">
            {q.covered_by_pilot ? <><s>{dollars(q.price_cents)}</s> <b>Free in the pilot</b></> : <b>{dollars(q.price_cents)}</b>} <small>{q.unit}</small>
          </span>
        ) : <span className="wr-quote-price soft">{failed ? 'We’ll confirm the price after reading' : 'Working out your quote…'}</span>}
      </div>
      <div className="wr-quote-eta">{q ? etaLabel(q.eta_minutes) : ' '}{q?.eta_minutes ? ' from upload to your room' : ''}</div>
      {q?.stages.length ? (
        <ol className="wr-quote-stages">{q.stages.map((s) => <li key={s.id}><span>{s.label}</span> <small>{Math.max(1, Math.round(s.minutes))} min</small></li>)}</ol>
      ) : null}
      <div className="wr-quote-inputs">
        <label>Pages <input type="number" min={1} max={400} value={pages} onChange={(e) => { setPages(Math.max(1, Math.min(400, Number(e.target.value) || 1))); setCounted(false); }} />
          <small>{counted ? 'counted from your file' : 'estimate: change it if you know'}</small></label>
        <label>Speaking roles <input type="number" min={1} max={120} value={roles} onChange={(e) => setRoles(Math.max(1, Math.min(120, Number(e.target.value) || 1)))} />
          <small>about how many characters speak</small></label>
      </div>
      <p className="wr-quote-note">Price and time are confirmed once we read your script. {q?.covered_by_pilot ? 'Nothing is charged during the pilot.' : 'You confirm payment before your script is read.'}</p>
    </section>
  );
}
