'use client';
// Sound Suite · Listen and score (order SOUND-LISTEN-SCORE). Everything the studio made for a production plays HERE, in
// the Enterprise console, not at an address someone has to find:
//   - "Needs scoring" first: blind sets awaiting a human CSI score (first), then score versions with no CSI yet
//   - ONE shared transport (play/pause/seek/time) over one media element: switching versions keeps the playhead and the
//     play state; trailer versions play picture + score, audio-only uses the AAC 256k copy; soundtrack takes too
//   - level-matched A/B: each version's measured gain-to-match is applied (relative to the loudest-needing one, so
//     nothing is boosted past full scale) and shown; blind letters are matched in the encode, so no gain is applied
//   - blind scoring: the CSI v1 sheet per letter (8 criteria, 0-10, weights 20/20/15/10/10/10/10/5, notes per criterion,
//     timecoded notes, listened-on devices), saved as a local draft; "Submit scores" (staff admin, once) writes them and
//     only then does the server reveal which letter was which, with the weighted totals and the pass rule
// Data: /api/console/sonicforge/listen (staff) and /api/console/sonicforge/media (private Blob, Range). Never rendered
// in presentation mode (SonicWorkbench is not mounted there). Helix: answers `genovus:ws-media` (play/pause/seek/take).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CRITERIA, CRITERION_LABEL, DEVICES, PASS, WEIGHTS, csiPass, type Criterion, type Device, type ListenView, type MediaItem, type MediaTake } from '@/lib/sound-listen';

const API = '/api/console/sonicforge/listen';
const MEDIA = '/api/console/sonicforge/media';
type Doc = ListenView & { can_submit?: boolean };
type BlindV = Doc['blind'][number];
type Src = { key: string; kind: 'version' | 'take' | 'blind'; label: string; url: string; video: boolean; gain: number | null; group: string };
type DraftLetter = { scores: Partial<Record<Criterion, number>>; notes: Partial<Record<Criterion, string>>; timecoded_notes: { at: string; note: string }[]; listened_on: Partial<Record<Device, boolean>> };
type Draft = Record<string, DraftLetter>;

const clock = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` : '—');
const sgn = (v: number) => (v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1));
const emptyLetter = (): DraftLetter => ({ scores: {}, notes: {}, timecoded_notes: [], listened_on: {} });
function atSeconds(v: unknown): number | null {
  const s = String(v ?? '').trim();
  const m = s.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  return m ? (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]) : null;
}

export function SoundListen({ slug, pending, register }: { slug: string; pending: string[]; register?: (play: (versionId: string) => void) => void }) {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API}?p=${encodeURIComponent(slug)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 404 ? 'no listening media yet' : r.status === 401 ? 'signed out' : `HTTP ${r.status}`);
      setDoc(await r.json()); setErr(null);
    } catch (e) { setErr((e as Error).message); }
  }, [slug]);
  useEffect(() => { setDoc(null); load(); }, [load]);

  // ---- sources
  const media = useCallback((f: string | undefined) => (f ? `${MEDIA}?p=${encodeURIComponent(slug)}&f=${encodeURIComponent(f)}` : ''), [slug]);
  const [picture, setPicture] = useState(true);
  const srcFor = useCallback((it: MediaItem): Src | null => {
    const f = picture && it.files.video ? it.files.video : it.files.audio ?? it.files.video;
    if (!f) return null;
    return { key: `v:${it.id}`, kind: 'version', label: it.label, url: media(f.path), video: f.type.startsWith('video/'), gain: it.gain_db, group: 'versions' };
  }, [picture, media]);
  const takeSrc = (t: MediaTake): Src => ({ key: `t:${t.id}`, kind: 'take', label: `${t.title ?? t.id} · ${t.take ?? t.id}`, url: t.src, video: false, gain: t.gain_db, group: 'takes' });
  const blindSrc = useCallback((b: BlindV, L: string): Src => ({ key: `b:${b.set_id}:${L}`, kind: 'blind', label: `Blind ${L}`, url: media(b.files[L]?.path), video: true, gain: 0, group: `blind:${b.set_id}` }), [media]);

  const playable = useMemo(() => (doc?.items ?? []).filter((i) => i.files.audio || i.files.video), [doc]);
  const sealed = useMemo(() => (doc?.items ?? []).filter((i) => i.sealed_by && !i.files.audio && !i.files.video), [doc]);
  // level match: attenuate relative to the largest positive gain in the group, so a +0.9 dB version is never clipped
  const maxGain = useMemo(() => ({
    versions: Math.max(0, ...playable.map((i) => i.gain_db ?? 0)),
    takes: Math.max(0, ...(doc?.takes ?? []).map((t) => t.gain_db ?? 0)),
  }), [playable, doc]);

  // ---- the one transport
  const el = useRef<HTMLVideoElement | null>(null);
  const [cur, setCur] = useState<Src | null>(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [vol, setVol] = useState(0.9);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const pendingSeek = useRef<{ t: number; play: boolean } | null>(null);
  const applied = (s: Src | null) => (!s || s.gain == null || s.kind === 'blind' ? 0 : s.gain - (s.group === 'takes' ? maxGain.takes : maxGain.versions));
  useEffect(() => { if (el.current) el.current.volume = Math.min(1, Math.max(0, vol * Math.pow(10, applied(cur) / 20))); });

  const select = useCallback((s: Src | null, opts?: { play?: boolean }) => {
    if (!s) return;
    const e = el.current;
    const keep = e && cur ? { t: e.currentTime, play: opts?.play ?? !e.paused } : { t: 0, play: Boolean(opts?.play) };
    pendingSeek.current = keep;
    setLoadErr(null);
    setCur(s);
  }, [cur]);
  useEffect(() => {
    const e = el.current;
    if (!e || !cur) return;
    if (e.getAttribute('src') !== cur.url) { e.src = cur.url; e.load(); }
  }, [cur]);
  const onMeta = () => {
    const e = el.current; if (!e) return;
    setDur(e.duration);
    const k = pendingSeek.current; pendingSeek.current = null;
    if (k) { e.currentTime = Math.min(k.t, Number.isFinite(e.duration) ? Math.max(0, e.duration - 0.05) : k.t); if (k.play) e.play().catch(() => setPlaying(false)); }
  };
  const toggle = () => { const e = el.current; if (!e || !cur) return; if (e.paused) e.play().catch(() => setLoadErr('The browser blocked playback: tap Play once.')); else e.pause(); };
  const seek = (s: number) => { const e = el.current; if (e) { e.currentTime = s; setT(s); } };

  // the rack's Play buttons (SonicWorkbench) and Helix's play-by-name land here
  const playVersion = useCallback((id: string) => {
    const it = playable.find((i) => i.id === id);
    if (it) select(srcFor(it), { play: true });
  }, [playable, select, srcFor]);
  useEffect(() => { register?.(playVersion); }, [register, playVersion]);
  // picture on/off: same version, same playhead
  useEffect(() => { if (cur?.kind === 'version') { const it = playable.find((i) => `v:${i.id}` === cur.key); if (it) select(srcFor(it)); } }, [picture]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Helix voice: play / pause / seek / load by name (version id, take title, "blind B")
  useEffect(() => {
    const on = (ev: Event) => {
      const d = (ev as CustomEvent<{ action: string; at?: unknown; take?: unknown; reply?: (r: Record<string, unknown>) => void }>).detail;
      const reply = d.reply ?? (() => {});
      if (!doc) return reply({ ok: false, error: 'The Sound Suite is still loading.' });
      if (d.take != null && String(d.take).trim()) {
        const w = String(d.take).toLowerCase().replace(/\s+/g, ' ').trim();
        const bl = w.match(/^(?:blind|letter|mix)\s*([a-z])$/);
        let s: Src | null = null;
        if (bl) { const b = doc.blind.find((x) => x.letters.includes(bl[1].toUpperCase())); if (b) s = blindSrc(b, bl[1].toUpperCase()); }
        if (!s) { const it = playable.find((i) => i.id.toLowerCase() === w || i.id.toLowerCase().replace(/^os-/, '') === w.replace(/^(version|os)[ -]?/, '')); if (it) s = srcFor(it); }
        if (!s) { const tk = doc.takes.find((x) => `${x.title ?? ''} ${x.take ?? ''} ${x.id}`.toLowerCase().includes(w)); if (tk) s = takeSrc(tk); }
        if (!s && sealed.some((i) => i.id.toLowerCase().includes(w))) return reply({ ok: false, error: `${w} is sealed until the blind set is scored; play the blind letters instead.` });
        if (!s) return reply({ ok: false, error: `Nothing called "${String(d.take)}" plays in the Sound Suite.` });
        select(s, { play: d.action === 'play' });
        return reply({ ok: true, loaded: s.label, playing: d.action === 'play' });
      }
      const e = el.current;
      if (!e || !cur) return reply({ ok: false, error: 'Nothing is loaded in the Sound Suite player yet. Name a version, a take or a blind letter.' });
      if (d.action === 'pause') { e.pause(); return reply({ ok: true, paused_at: clock(e.currentTime) }); }
      if (d.action === 'seek') { const s = atSeconds(d.at); if (s == null) return reply({ ok: false, error: 'Say a time like 1:04.' }); seek(s); return reply({ ok: true, at: clock(s) }); }
      e.play().then(() => reply({ ok: true, playing: cur.label, at: clock(e.currentTime) })).catch(() => reply({ ok: false, error: 'The browser blocked playback until the operator taps Play once.' }));
    };
    window.addEventListener('genovus:ws-media', on);
    return () => window.removeEventListener('genovus:ws-media', on);
  });

  // ---- blind scoring drafts (this browser only until submitted)
  const dkey = (set: string) => `sl.draft.${slug}.${set}`;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  useEffect(() => {
    const out: Record<string, Draft> = {};
    for (const b of doc?.blind ?? []) { try { out[b.set_id] = JSON.parse(localStorage.getItem(dkey(b.set_id)) || '{}'); } catch { out[b.set_id] = {}; } }
    setDrafts(out);
  }, [doc?.blind?.length, slug]); // eslint-disable-line react-hooks/exhaustive-deps
  const patch = (set: string, L: string, f: (x: DraftLetter) => DraftLetter) => setDrafts((all) => {
    const d = { ...(all[set] ?? {}) };
    d[L] = f({ ...emptyLetter(), ...(d[L] ?? {}) });
    localStorage.setItem(dkey(set), JSON.stringify(d));
    return { ...all, [set]: d };
  });
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async (b: BlindV) => {
    setBusy(true); setMsg(null);
    try {
      const d = drafts[b.set_id] ?? {};
      const letters = Object.fromEntries(b.letters.map((L) => [L, { ...emptyLetter(), ...(d[L] ?? {}) }]));
      const r = await fetch(`${API}?p=${encodeURIComponent(slug)}&set=${encodeURIComponent(b.set_id)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ letters }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(j.error ?? `HTTP ${r.status}`); return; }
      setDoc(j); setConfirm(null); localStorage.removeItem(dkey(b.set_id));
      setMsg(j.ledger === 'queued' ? 'Scores submitted. Mission Control records them as csi.scored on the next studio PC pull.' : 'Scores saved; the Mission Control inbox write failed, so tell Claude Code to record them.');
    } finally { setBusy(false); }
  };

  if (err && !doc) return <div className="sl-room fg-well fg-pad"><span className="fg-label">Listen and score</span><p>{err === 'no listening media yet' ? 'No listening media published yet (mission-control sonic_media.py + scripts/upload-sonic-media.mjs).' : err}</p></div>;
  if (!doc) return <div className="sl-room fg-well fg-pad"><span className="fg-label">Listen and score</span><p>Loading the listening rack…</p></div>;

  // ---- one obvious path (operator 2026-12-10: "too many gates blocking my ability to simply listen and evaluate"):
  //   Start listening -> letter A plays -> A/B/C sit in the player (switching keeps the playhead) -> the sheet under the
  //   player is the letter you are hearing -> one Submit. Scored sets collapse to one results line; the rest folds away.
  const openBlind = doc.blind.filter((b) => !b.submitted);
  const doneBlind = doc.blind.filter((b) => b.submitted);
  const curItem = cur?.kind === 'version' ? playable.find((i) => `v:${i.id}` === cur.key) : null;
  const curSet = cur?.kind === 'blind' ? doc.blind.find((b) => cur.group === `blind:${b.set_id}`) ?? null : null;
  const active = curSet && !curSet.submitted ? curSet : null;
  const curL = cur?.kind === 'blind' ? cur.label.replace(/^Blind\s+/, '') : null;
  const startBlind = (b: BlindV) => { select(blindSrc(b, b.letters[0]), { play: true }); document.getElementById('sl-player')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  const rated = (b: BlindV, L: string) => CRITERIA.filter((c) => typeof drafts[b.set_id]?.[L]?.scores?.[c] === 'number').length;
  const complete = (b: BlindV) => b.letters.every((L) => rated(b, L) === CRITERIA.length);

  return (
    <section className="sl-room" aria-label="Listen and score">
      {/* ---------------- what to do now */}
      {openBlind.length && !active ? openBlind.map((b) => (
        <div key={b.set_id} className="sl-start">
          <div><b>Blind listen · {b.title}</b><span>{b.letters.length} versions, same picture, same loudness. You won’t see which is which until you submit.</span></div>
          <button type="button" className="fg-btn sl-go" onClick={() => startBlind(b)}>▶ Start listening</button>
        </div>
      )) : null}

      {/* ---------------- the player (A/B/C live here while a blind set is playing) */}
      <div id="sl-player" className="sl-player" data-video={cur?.video && (cur.kind !== 'version' || picture) ? '1' : '0'}>
        <video ref={el} playsInline preload="metadata" onLoadedMetadata={onMeta} onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onError={() => setLoadErr(cur?.kind === 'version' && curItem?.sealed_by ? 'Sealed until the blind set is scored.' : 'This file did not load (signed out, or not uploaded).')} aria-label={cur ? `Player: ${cur.label}` : 'Player'} />
        <div className="sl-transport">
          <button type="button" className="fg-btn" onClick={toggle} disabled={!cur} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
          {curSet ? (
            <span className="sl-letters sl-big" role="group" aria-label="Blind letters">
              {curSet.letters.map((L) => { const s = blindSrc(curSet, L); return <button key={L} type="button" className="sl-letter" aria-pressed={cur?.key === s.key} onClick={() => select(s)}>{L}</button>; })}
            </span>
          ) : null}
          <span className="num sl-time" aria-live="off">{clock(t)} / {clock(dur)}</span>
          <input type="range" className="sl-seek" min={0} max={dur || 1} step={0.1} value={Math.min(t, dur || 1)} onChange={(e) => seek(Number(e.target.value))} disabled={!cur} aria-label="Seek" />
          <label className="sl-vol"><span className="fg-label">Vol</span><input type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => setVol(Number(e.target.value))} aria-label="Monitor volume" /></label>
        </div>
        <div className="sl-now">
          {cur ? <><b>{cur.label}</b>{curSet ? <span>switching letters keeps your place</span> : null}</>
            : <span>{openBlind.length ? 'Press Start listening above.' : 'Pick a version or a take below.'}</span>}
          {loadErr ? <em className="sl-err">{loadErr}</em> : null}
        </div>
      </div>

      {/* ---------------- score the letter you are hearing */}
      {active && curL ? (() => {
        const b = active; const L = curL;
        const x = { ...emptyLetter(), ...(drafts[b.set_id]?.[L] ?? {}) };
        const p = csiPass(x.scores);
        return (
          <div className="sl-blind">
            <div className="sw-row">
              <span className="fg-label">Your score for {L}</span>
              <span className="sl-progress">{b.letters.map((K) => <span key={K} data-done={rated(b, K) === CRITERIA.length ? '1' : '0'}>{K} {rated(b, K)}/{CRITERIA.length}</span>)}</span>
              <span className="sw-small">CSI {p.index == null ? '—' : <b className="num">{p.index.toFixed(1)}</b>}</span>
            </div>
            <div className="sl-quick">
              {CRITERIA.map((c) => (
                <div key={c} className="sl-qrow">
                  <label htmlFor={`sl-${b.set_id}-${L}-${c}`}>{CRITERION_LABEL[c]}</label>
                  <input id={`sl-${b.set_id}-${L}-${c}`} type="range" min={0} max={10} step={0.5} value={x.scores[c] ?? 5} data-set={typeof x.scores[c] === 'number' ? '1' : '0'}
                    onChange={(e) => { const n = Number(e.target.value); patch(b.set_id, L, (y) => ({ ...y, scores: { ...y.scores, [c]: n } })); }}
                    onClick={(e) => { const n = Number((e.target as HTMLInputElement).value); patch(b.set_id, L, (y) => ({ ...y, scores: { ...y.scores, [c]: n } })); }} />
                  <b className="num">{typeof x.scores[c] === 'number' ? x.scores[c] : '—'}</b>
                </div>
              ))}
            </div>
            <div className="sl-notes">
              <input type="text" placeholder={`Note on ${L} at ${clock(t)} (Enter to add)`} maxLength={400}
                onKeyDown={(e) => { const v = e.currentTarget.value.trim(); if (e.key === 'Enter' && v) { const at = clock(el.current?.currentTime ?? 0); patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: [...y.timecoded_notes, { at, note: v }] })); e.currentTarget.value = ''; } }} />
              {x.timecoded_notes.map((n, k) => <span key={k} className="sl-note"><code>{n.at}</code> {n.note} <button type="button" aria-label="Remove note" onClick={() => patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: y.timecoded_notes.filter((_, j) => j !== k) }))}>×</button></span>)}
            </div>
            <div className="sw-row sl-submit">
              {complete(b) ? (doc.can_submit
                ? <button type="button" className="fg-btn" disabled={busy} onClick={() => submit(b)}>{busy ? 'Submitting…' : `Submit ${b.letters.join('/')} and reveal`}</button>
                : <span className="sw-small">Submitting is for a staff admin.</span>)
                : <span className="sw-small">Move every slider for each letter (A/B/C above), then Submit appears. Your draft saves as you go.</span>}
              {msg ? <em className="sl-err">{msg}</em> : null}
            </div>
          </div>
        );
      })() : null}

      {/* ---------------- results: one line per scored set */}
      {doneBlind.map((b) => {
        const done = b.submitted!; const rv = doc.reveal?.[b.set_id];
        return (
          <details key={b.set_id} className="sl-result">
            <summary><b>{b.title}</b> · {b.letters.map((L) => `${L} ${rv?.mapping?.[L] ?? '?'} ${done.letters[L].index.toFixed(1)}`).join(' · ')}</summary>
            <table className="sl-sheet"><thead><tr><th>Letter</th><th>Was</th>{CRITERIA.map((c) => <th key={c} title={CRITERION_LABEL[c]}>{CRITERION_LABEL[c]} <i>{WEIGHTS[c]}</i></th>)}<th>CSI</th></tr></thead>
              <tbody>{b.letters.map((L) => { const x = done.letters[L]; return (
                <tr key={L}><th>{L}</th><td><b>{rv?.mapping?.[L] ?? '—'}</b></td>
                  {CRITERIA.map((c) => <td key={c} className="num" data-low={x.scores[c] < PASS.each ? '1' : '0'} title={x.notes?.[c] ?? ''}>{x.scores[c]}</td>)}
                  <td className="num"><b>{x.index.toFixed(1)}</b></td></tr>
              ); })}</tbody></table>
            <p className="sw-small">Scored {new Date(done.submitted_at).toLocaleString()} by {done.reviewer.name}. Notes: {b.letters.flatMap((L) => Object.values(done.letters[L].notes ?? {}).map((n) => `${L}: ${n}`)).join(' · ') || 'none'}</p>
          </details>
        );
      })}

      {/* ---------------- everything else, folded */}
      <details className="sl-more" open={!openBlind.length && !doneBlind.length}>
        <summary>All versions and soundtrack takes</summary>
        <div className="sl-rack" role="group" aria-label="Score versions">
          <div className="sl-chips">
            {playable.map((i) => { const s = srcFor(i)!; return (
              <button key={i.id} type="button" className="sl-chip" aria-pressed={cur?.key === s.key} onClick={() => select(s, { play: true })}><b>{i.label}</b>{i.internal_control ? <em>internal control</em> : null}</button>
            ); })}
          </div>
          {doc.takes.length ? (
            <div className="sl-chips">
              {doc.takes.map((tk) => { const s = takeSrc(tk); return (
                <button key={tk.id} type="button" className="sl-chip" aria-pressed={cur?.key === s.key} onClick={() => select(s, { play: true })}><b>{tk.title ?? tk.id}</b><span>{tk.take ?? tk.id}</span></button>
              ); })}
            </div>) : null}
          <label className="sl-pic"><input type="checkbox" checked={picture} onChange={(e) => setPicture(e.target.checked)} /> Show picture with versions</label>
          {sealed.length ? <span className="sw-small">{sealed.map((i) => i.label).join(', ')} play by name after its blind set is scored.</span> : null}
        </div>
      </details>
    </section>
  );
}
