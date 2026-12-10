'use client';
// Creative Studio: the CLIENT door of the Client Workspace (genovus.io/creative-studio). A signed-in client member sees
// their own productions and only what Genovus marked client-ready: watch or listen (client-scoped stream), open rooms
// and magazines, leave timecoded notes, send requests (drafts for Genovus), score items sent for scoring (CSI), upload
// references, and ask Helix about their own work. Everything comes from /api/creative-studio (one projection, one filter).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Wordmark } from '@/components/Wordmark';
import { CSI_CRITERIA, clock, bytes as fmtBytes, type ClientAsset, type ClientProduction, type ClientView } from '@/lib/client-workspace';

type Data = ClientView & { preview: boolean; can_write: boolean; me: { name: string } };
const ET = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function CreativeStudio({ as, production }: { as: string | null; production: string | null }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const qs = as ? `as=${encodeURIComponent(as)}&` : '';
  const load = useCallback((visit = false) => fetch(`/api/creative-studio?${qs}${visit ? `visit=${encodeURIComponent(location.pathname)}` : ''}`, { cache: 'no-store' })
    .then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Not available.'); return r.json(); })
    .then((j: Data) => { setD(j); setErr(null); }).catch((e) => setErr(e.message)), [qs]);
  useEffect(() => { void load(true); }, [load, production]);

  const post = async (body: Record<string, unknown>) => {
    const r = await fetch('/api/creative-studio', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...(as ? { as } : {}), ...body }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) await load();
    return { ok: r.ok, ...j } as { ok: boolean; error?: string; total?: number };
  };

  if (err) return <div className="cs cs-center"><Wordmark size={30} /><p className="cs-err">{err}</p></div>;
  if (!d) return <div className="cs cs-center" aria-busy="true"><Wordmark size={30} /><p className="cs-soft">Opening your studio…</p></div>;
  const p = production ? d.productions.find((x) => x.slug === production) ?? null : null;
  const home = `/creative-studio${as ? `?as=${encodeURIComponent(as)}` : ''}`;

  return (
    <div className="cs">
      <header className="cs-top">
        <Link href={home} className="cs-brand" aria-label="Creative Studio home"><Wordmark size={22} /><span>Creative Studio</span></Link>
        <span className="cs-acct">{d.account.name}{d.preview ? <em className="cs-preview">{d.can_write ? 'Synthetic fixture account · render check' : 'Staff preview · read-only'}</em> : null}</span>
      </header>
      {production && !p ? <main className="cs-main"><p className="cs-err">This production isn’t shared with you yet.</p><Link className="cs-btn" href={home}>Back to your studio</Link></main>
        : p ? <Production p={p} d={d} as={as} post={post} home={home} reload={load} />
        : <Home d={d} as={as} />}
      <Helix as={as} production={p?.slug ?? null} canWrite={d.can_write} reload={load} />
      <footer className="cs-foot">Powered by <Wordmark size={12} flat /> Motion</footer>
    </div>
  );
}

function Home({ d, as }: { d: Data; as: string | null }) {
  const total = d.productions.reduce((s, p) => s + p.assets.length, 0);
  return (
    <main className="cs-main">
      <section className="cs-hero">
        <span className="cs-eyebrow">Your Creative Studio</span>
        <h1>{d.productions.length ? <>Welcome back{d.me.name ? `, ${d.me.name}` : ''}.<br />Your work is ready to see.</> : <>Welcome{d.me.name ? `, ${d.me.name}` : ''}.<br />Your first screening is on its way.</>}</h1>
        <p>{d.productions.length ? `${total} piece${total === 1 ? '' : 's'} across ${d.productions.length} production${d.productions.length === 1 ? '' : 's'}: watch, listen, leave notes at the exact moment, and ask for what you want next.` : 'Genovus shares each piece here the moment it is ready for you.'}</p>
      </section>
      <section className="cs-grid" aria-label="Your productions">
        {d.productions.map((p) => (
          <Link key={p.slug} className="cs-card" href={`/creative-studio/${p.slug}${as ? `?as=${encodeURIComponent(as)}` : ''}`} style={{ ['--acc' as string]: p.accent ?? '#F58C36' }}>
            <span className="cs-eyebrow">{[p.kind, p.stage].filter(Boolean).join(' · ')}</span>
            <h2>{p.title}</h2>
            {p.summary ? <p>{p.summary}</p> : null}
            <ul>{p.assets.slice(0, 4).map((a) => <li key={a.id}><i aria-hidden>{a.play?.type === 'audio' ? '≋' : a.play ? '▶' : a.kind === 'magazine' ? '▤' : '◇'}</i>{a.label}</li>)}</ul>
            <span className="cs-go">Open ›</span>
          </Link>
        ))}
      </section>
      {d.requests.length ? (
        <section className="cs-panel" aria-label="Your requests">
          <h3>Your requests</h3>
          <ul className="cs-reqs">{d.requests.slice(0, 8).map((r) => <li key={r.id}><b>{r.title}</b><span className={`cs-status s-${r.status}`}>{r.status === 'draft' ? 'with Genovus' : r.status.replace('_', ' ')}</span><span className="cs-soft">{ET(r.at)}{r.via === 'helix' ? ' · via Helix' : ''}</span></li>)}</ul>
        </section>
      ) : null}
    </main>
  );
}

function Production({ p, d, as, post, home, reload }: { p: ClientProduction; d: Data; as: string | null; post: (b: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; total?: number }>; home: string; reload: () => Promise<void> }) {
  const playable = p.assets.filter((a) => a.play);
  const [cur, setCur] = useState<string>(playable[0]?.id ?? p.assets[0]?.id);
  const a = p.assets.find((x) => x.id === cur) ?? p.assets[0];
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [t, setT] = useState(0);
  const notes = useMemo(() => p.comments.filter((c) => c.asset === a?.id).sort((x, y) => (x.at_s ?? 0) - (y.at_s ?? 0)), [p.comments, a?.id]);
  const src = a?.play ? `${a.play.src}${as ? `&as=${encodeURIComponent(as)}` : ''}` : null;
  return (
    <main className="cs-main cs-prod" style={{ ['--acc' as string]: p.accent ?? '#F58C36' }}>
      <nav className="cs-crumbs"><Link href={home}>Your studio</Link> <span aria-hidden>›</span> {p.title}</nav>
      <header className="cs-phead">
        <div><span className="cs-eyebrow">{[p.kind, p.stage].filter(Boolean).join(' · ')}</span><h1>{p.title}</h1>{p.summary ? <p>{p.summary}</p> : null}</div>
        {p.links.length ? <div className="cs-rooms">{p.links.map((l) => <a key={l.href + l.label} className="cs-btn ghost" href={l.href} target="_blank" rel="noreferrer">{l.label} ↗</a>)}</div> : null}
      </header>

      <div className="cs-stage">
        <div className="cs-screen">
          {a?.play?.type === 'video' && src ? <video key={src} ref={media} src={src} controls playsInline preload="metadata" onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} aria-label={a.label} />
            : a?.play?.type === 'audio' && src ? (
              <div className="cs-audio">
                <div className="cs-wave" aria-hidden>{Array.from({ length: 64 }, (_, i) => <span key={i} style={{ height: `${18 + Math.round(60 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11)))}%` }} className={a.duration_s && i / 64 < t / (a.duration_s || 1) ? 'on' : ''} />)}</div>
                <audio key={src} ref={media} src={src} controls preload="metadata" onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} aria-label={a.label} />
              </div>
            ) : a?.link ? (
              <div className="cs-roomcard"><span className="cs-eyebrow">{a.kind_label}</span><h2>{a.label}</h2><p>{a.detail ?? `Opens in the ${a.link.label}.`}</p><a className="cs-btn" href={a.link.href} target="_blank" rel="noreferrer">Open in the {a.link.label} ↗</a></div>
            ) : <div className="cs-roomcard"><span className="cs-eyebrow">{a?.kind_label}</span><h2>{a?.label}</h2><p>{a?.detail ?? 'Genovus will share the screening link here.'}</p></div>}
          <div className="cs-nowline"><b>{a?.label}</b>{a?.version ? <span>{a.version}</span> : null}{a?.status ? <span>{a.status}</span> : null}{a?.play ? <span className="cs-tc">{clock(t)}</span> : null}</div>
          {a?.files.length ? <ul className="cs-files" aria-label="Downloads">{a.files.map((f) => <li key={f.href}><a href={f.href} target="_blank" rel="noreferrer">{f.name}</a><span className="cs-soft">{f.size ? fmtBytes(f.size) : ''}</span></li>)}</ul> : null}
        </div>
        <aside className="cs-list" aria-label="In this production">
          <span className="cs-eyebrow">In this production</span>
          {p.assets.map((x) => (
            <button key={x.id} type="button" className={`cs-item ${x.id === a?.id ? 'on' : ''}`} aria-pressed={x.id === a?.id} onClick={() => { setCur(x.id); setT(0); }}>
              <i aria-hidden>{x.play?.type === 'audio' ? '≋' : x.play ? '▶' : x.kind === 'magazine' ? '▤' : '◇'}</i>
              <span><b>{x.label}</b><small>{x.kind_label}{x.duration_s ? ` · ${clock(x.duration_s)}` : ''}{x.scoring ? ' · score it' : ''}</small></span>
            </button>
          ))}
        </aside>
      </div>

      <div className="cs-cols">
        {a ? <Notes a={a} notes={notes} t={t} canWrite={d.can_write} seek={(s) => { if (media.current) { media.current.currentTime = s; void media.current.play().catch(() => {}); } }} post={(text, at) => post({ action: 'comment', asset: a.id, at_s: at, text })} /> : null}
        <div className="cs-stack">
          {a?.scoring ? <Scoring a={a} canWrite={d.can_write} post={(criteria, note) => post({ action: 'score', asset: a.id, criteria, note })} /> : null}
          <Request p={p} a={a ?? null} canWrite={d.can_write} post={(title, detail, asset) => post({ action: 'request', production: p.slug, asset, title, detail })} />
          <Upload p={p} as={as} canWrite={d.can_write} uploads={d.uploads.filter((u) => u.production === p.slug)} reload={reload} />
        </div>
      </div>
    </main>
  );
}

function Notes({ a, notes, t, canWrite, seek, post }: { a: ClientAsset; notes: ClientProduction['comments']; t: number; canWrite: boolean; seek: (s: number) => void; post: (text: string, at: number | null) => Promise<{ ok: boolean; error?: string }> }) {
  const [text, setText] = useState('');
  const [pin, setPin] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const at = a.play && pin ? Math.floor(t) : null;
  return (
    <section className="cs-panel cs-notes" aria-label="Notes">
      <h3>Notes{a.play ? ' at the moment' : ''}</h3>
      <form onSubmit={async (e) => { e.preventDefault(); const r = await post(text, at); setMsg(r.ok ? 'Sent to Genovus.' : r.error ?? 'Not sent.'); if (r.ok) setText(''); }}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={a.play ? 'What do you feel at this moment?' : 'Your note'} rows={3} disabled={!canWrite} aria-label="Your note" />
        <div className="cs-formrow">
          {a.play ? <label className="cs-pin"><input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} /> at {clock(Math.floor(t))}</label> : <span />}
          <button className="cs-btn" type="submit" disabled={!canWrite || !text.trim()}>Leave note</button>
        </div>
        {msg ? <p className="cs-soft" role="status">{msg}</p> : null}
      </form>
      <ul className="cs-notelist">{notes.map((c) => (
        <li key={c.id}>{c.at_s != null ? <button type="button" className="cs-tcbtn" onClick={() => seek(c.at_s!)}>{clock(c.at_s)}</button> : <span className="cs-tcbtn off">note</span>}
          <div><p>{c.text}</p><span className="cs-soft">{c.by.name}{c.from === 'staff' ? ' · Genovus' : ''} · {ET(c.at)}</span></div></li>
      ))}{!notes.length ? <li className="cs-soft">No notes on this one yet.</li> : null}</ul>
    </section>
  );
}

function Scoring({ a, canWrite, post }: { a: ClientAsset; canWrite: boolean; post: (c: Record<string, number>, note: string) => Promise<{ ok: boolean; error?: string; total?: number }> }) {
  const [c, setC] = useState<Record<string, number | null>>(() => Object.fromEntries(CSI_CRITERIA.map((x) => [x.id, a.my_score?.criteria[x.id] ?? null])));
  const rated = CSI_CRITERIA.filter((x) => c[x.id] != null).length;
  const complete = rated === CSI_CRITERIA.length;
  const [note, setNote] = useState(a.my_score?.note ?? '');
  const [msg, setMsg] = useState<string | null>(a.my_score ? 'Your score is in. You can change it any time.' : null);
  return (
    <section className="cs-panel cs-score" aria-label="Score this piece">
      <h3>Score this piece</h3>
      <p className="cs-soft">Genovus sent this for your score: the same eight things our studio scores, 0 to 10. Nothing is pre-filled; rate all eight.</p>
      <div className="cs-sliders">{CSI_CRITERIA.map((x) => (
        <label key={x.id}><span>{x.label}</span><input type="range" min={0} max={10} step={1} value={c[x.id] ?? 5} data-unrated={c[x.id] == null ? '' : undefined} style={c[x.id] == null ? { opacity: 0.35 } : undefined} disabled={!canWrite} onChange={(e) => setC({ ...c, [x.id]: Number(e.target.value) })} onClick={(e) => { if (c[x.id] == null) setC({ ...c, [x.id]: Number((e.target as HTMLInputElement).value) }); }} aria-valuetext={c[x.id] == null ? 'not rated' : String(c[x.id])} /><b>{c[x.id] ?? '—'}</b></label>
      ))}</div>
      <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything to add?" disabled={!canWrite} aria-label="Score note" />
      <button className="cs-btn" type="button" disabled={!canWrite || !complete} onClick={async () => { if (!complete) return; const r = await post(c as Record<string, number>, note); setMsg(r.ok ? `Thank you. Your score: ${r.total}/100.` : r.error ?? 'Not saved.'); }}>Send my score</button>
      {!complete ? <p className="cs-soft">{rated} of {CSI_CRITERIA.length} rated</p> : null}
      {msg ? <p className="cs-soft" role="status">{msg}</p> : null}
    </section>
  );
}

function Request({ p, a, canWrite, post }: { p: ClientProduction; a: ClientAsset | null; canWrite: boolean; post: (title: string, detail: string, asset: string | null) => Promise<{ ok: boolean; error?: string }> }) {
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [about, setAbout] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <section className="cs-panel" aria-label="Ask for something">
      <h3>Ask for something</h3>
      <form onSubmit={async (e) => { e.preventDefault(); const r = await post(title, detail, about && a ? a.id : null); setMsg(r.ok ? 'Sent to Genovus as a request. Someone reviews it before anything changes.' : r.error ?? 'Not sent.'); if (r.ok) { setTitle(''); setDetail(''); } }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="A new cut, a change, a magazine idea…" disabled={!canWrite} aria-label="Request title" />
        <textarea rows={3} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Tell us more (optional)" disabled={!canWrite} aria-label="Request details" />
        <div className="cs-formrow">{a ? <label className="cs-pin"><input type="checkbox" checked={about} onChange={(e) => setAbout(e.target.checked)} /> about “{a.label}”</label> : <span />}<button className="cs-btn" type="submit" disabled={!canWrite || !title.trim()}>Send request</button></div>
      </form>
      {msg ? <p className="cs-soft" role="status">{msg}</p> : null}
      {p.requests.length ? <ul className="cs-reqs">{p.requests.slice(0, 6).map((r) => <li key={r.id}><b>{r.title}</b><span className={`cs-status s-${r.status}`}>{r.status === 'draft' ? 'with Genovus' : r.status.replace('_', ' ')}</span></li>)}</ul> : null}
    </section>
  );
}

function Upload({ p, as, canWrite, uploads, reload }: { p: ClientProduction; as: string | null; canWrite: boolean; uploads: ClientView['uploads']; reload: () => Promise<void> }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section className="cs-panel" aria-label="References">
      <h3>Share a reference</h3>
      <p className="cs-soft">Images, PDF, MP3/WAV, MP4 or text, up to 4 MB. Bigger files: send a link in a request.</p>
      <input type="file" disabled={!canWrite || busy} aria-label="Choose a reference file" onChange={async (e) => {
        const f = e.target.files?.[0]; if (!f) return;
        setBusy(true); setMsg(null);
        const fd = new FormData(); fd.set('file', f); fd.set('production', p.slug); if (as) fd.set('as', as);
        const r = await fetch('/api/creative-studio/upload', { method: 'POST', body: fd });
        const j = await r.json().catch(() => ({}));
        setBusy(false); setMsg(r.ok ? 'Shared with Genovus.' : j.error ?? 'Not uploaded.'); e.target.value = '';
        if (r.ok) await reload();
      }} />
      {msg ? <p className="cs-soft" role="status">{msg}</p> : null}
      {uploads.length ? <ul className="cs-reqs">{uploads.slice(0, 6).map((u) => <li key={u.id}><b>{u.name}</b><span className="cs-soft">{fmtBytes(u.bytes)} · {ET(u.at)}</span></li>)}</ul> : null}
    </section>
  );
}

function Helix({ as, production, canWrite, reload }: { as: string | null; production: string | null; canWrite: boolean; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<{ role: 'user' | 'helix'; text: string; request?: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const ask = async (question: string) => {
    if (!question.trim()) return;
    setTurns((t) => [...t, { role: 'user', text: question }]); setQ(''); setBusy(true);
    const r = await fetch('/api/creative-studio/helix', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, production, ...(as ? { as } : {}) }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    setTurns((t) => [...t, { role: 'helix', text: r.ok ? j.answer : j.error ?? 'Helix couldn’t answer just now.', request: !!j.request }]);
    if (j.request) await reload();
  };
  return (
    <div className={`cs-helix ${open ? 'open' : ''}`}>
      {open ? (
        <section className="cs-hpanel" aria-label="Ask Helix">
          <header><img src="/brand/genovus/genovus-egg.svg" alt="" width={22} height={22} /><b>Helix</b><span className="cs-soft">knows your productions, only yours</span><button type="button" className="cs-x" aria-label="Close Helix" onClick={() => setOpen(false)}>×</button></header>
          <div className="cs-turns" aria-live="polite">
            {!turns.length ? <p className="cs-soft">Ask about your versions, or tell Helix what you’d like next. Anything you ask for goes to Genovus as a request.</p> : null}
            {turns.map((t, i) => <p key={i} className={`cs-turn ${t.role}`}>{t.text}{t.request ? <em className="cs-sent">Request sent to Genovus</em> : null}</p>)}
            {busy ? <p className="cs-turn helix cs-soft">…</p> : null}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={canWrite ? 'Ask Helix' : 'Ask Helix (preview: nothing is saved)'} aria-label="Ask Helix" />
            <button className="cs-btn" type="submit" disabled={busy || !q.trim()}>Ask</button>
          </form>
        </section>
      ) : <button type="button" className="cs-hbtn" onClick={() => setOpen(true)}><img src="/brand/genovus/genovus-egg.svg" alt="" width={20} height={20} />Ask Helix</button>}
    </div>
  );
}
