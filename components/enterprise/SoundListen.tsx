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

  const openBlind = doc.blind.filter((b) => !b.submitted);
  const needCount = openBlind.length + (pending.length ? 1 : 0);
  const curItem = cur?.kind === 'version' ? playable.find((i) => `v:${i.id}` === cur.key) : null;

  return (
    <section className="sl-room" aria-label="Listen and score">
      {/* ---------------- needs scoring */}
      <div className="sl-needs" data-n={needCount}>
        <span className="fg-label">Needs scoring · {needCount ? `${needCount} item${needCount > 1 ? 's' : ''}` : 'nothing waiting'}</span>
        <ul>
          {openBlind.map((b) => (
            <li key={b.set_id} data-k="blind"><b>Blind set {b.title}</b> <span>({b.letters.join('/')}) · same picture, level-matched in the encode (spread {b.level_match.spread_LU ?? '—'} LU) · score every letter, then submit to reveal the key</span>
              <button type="button" className="fg-btn sm" onClick={() => { select(blindSrc(b, b.letters[0])); document.getElementById(`sl-blind-${b.set_id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }}>Start blind listen</button></li>
          ))}
          {pending.length ? <li data-k="versions"><b>{pending.length} score version{pending.length > 1 ? 's' : ''}</b> <span>with no human CSI yet: {pending.join(', ')} · they play below; CSI comes from a blind set</span></li> : null}
          {!needCount ? <li>Every blind set has submitted scores.</li> : null}
        </ul>
      </div>

      {/* ---------------- transport */}
      <div className="sl-player" data-video={cur?.video && (cur.kind !== 'version' || picture) ? '1' : '0'}>
        <video ref={el} playsInline preload="metadata" onLoadedMetadata={onMeta} onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onError={() => setLoadErr(cur?.kind === 'version' && curItem?.sealed_by ? 'Sealed until the blind set is scored.' : 'This file did not load (signed out, or not uploaded).')} aria-label={cur ? `Player: ${cur.label}` : 'Player'} />
        <div className="sl-transport">
          <button type="button" className="fg-btn" onClick={toggle} disabled={!cur} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
          <span className="num sl-time" aria-live="off">{clock(t)} / {clock(dur)}</span>
          <input type="range" className="sl-seek" min={0} max={dur || 1} step={0.1} value={Math.min(t, dur || 1)} onChange={(e) => seek(Number(e.target.value))} disabled={!cur} aria-label="Seek" />
          <label className="sl-vol"><span className="fg-label">Vol</span><input type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => setVol(Number(e.target.value))} aria-label="Monitor volume" /></label>
          <label className="sl-pic"><input type="checkbox" checked={picture} onChange={(e) => setPicture(e.target.checked)} /> Picture (versions)</label>
        </div>
        <div className="sl-now">
          {cur ? <><b>{cur.label}</b> <span>{cur.kind === 'blind' ? 'matched in the encode · no gain applied' : cur.gain == null ? 'no match data · played as is' : `gain to match ${sgn(cur.gain)} dB · applied ${sgn(applied(cur))} dB (headroom kept for the loudest-needing one)`}</span></>
            : <span>Pick a version, a take or a blind letter. Switching keeps the playhead.</span>}
          {loadErr ? <em className="sl-err">{loadErr}</em> : null}
        </div>
      </div>

      {/* ---------------- listening rack */}
      <div className="sl-rack" role="group" aria-label="Score versions">
        <span className="fg-label">Score versions · level-matched to {doc.reference_version ?? 'the reference'}</span>
        <div className="sl-chips">
          {playable.map((i) => {
            const s = srcFor(i)!;
            return (
              <button key={i.id} type="button" className="sl-chip" aria-pressed={cur?.key === s.key} onClick={() => select(s)} title={`${i.files.audio?.codec ?? ''}${i.files.video ? ` · ${i.files.video.codec}` : ''}`}>
                <b>{i.label}</b><span className="num">{i.gain_db == null ? 'no match data' : i.id === doc.reference_version ? 'reference' : `${sgn(i.gain_db)} dB`}</span>{i.internal_control ? <em>internal control</em> : null}
              </button>
            );
          })}
          {sealed.map((i) => <span key={i.id} className="sl-chip" data-sealed="1" title="Sealed: hearing it by name before scoring would break the blind"><b>{i.label}</b><span>sealed until the blind set is scored</span></span>)}
        </div>
        {doc.takes.length ? (<>
          <span className="fg-label">Soundtrack takes · level-matched to -14 LUFS</span>
          <div className="sl-chips">
            {doc.takes.map((tk) => { const s = takeSrc(tk); return (
              <button key={tk.id} type="button" className="sl-chip" aria-pressed={cur?.key === s.key} onClick={() => select(s)}><b>{tk.title ?? tk.id}</b><span>{tk.take ?? tk.id} · {tk.lufs ?? '—'} LUFS{tk.gain_db != null ? ` · ${sgn(tk.gain_db)} dB` : ''}</span></button>
            ); })}
          </div></>) : null}
      </div>

      {/* ---------------- blind sets */}
      {doc.blind.map((b) => {
        const d = drafts[b.set_id] ?? {};
        const done = b.submitted;
        const rv = doc.reveal?.[b.set_id];
        const complete = b.letters.every((L) => CRITERIA.every((c) => typeof d[L]?.scores?.[c] === 'number'));
        return (
          <div key={b.set_id} id={`sl-blind-${b.set_id}`} className="sl-blind" data-done={done ? '1' : '0'}>
            <div className="sw-row">
              <span className="fg-label">Blind set · {b.title} · {done ? 'scored' : 'awaiting your score'}</span>
              <span className="sl-letters" role="group" aria-label="Blind letters">
                {b.letters.map((L) => { const s = blindSrc(b, L); return <button key={L} type="button" className="sl-letter" aria-pressed={cur?.key === s.key} onClick={() => select(s)}>{L}</button>; })}
              </span>
              <span className="sw-small">Same picture stream · matched to {b.level_match.target_I_LUFS ?? '—'} LUFS (spread {b.level_match.spread_LU ?? '—'} LU, tolerance ±{b.level_match.tolerance_LU ?? '—'} LU). Pass = ≥ {PASS.overall} overall and every criterion ≥ {PASS.each}. Index = Σ weight × rating / 10.</span>
            </div>

            {done ? (
              <div className="sl-reveal">
                <table className="sl-sheet"><thead><tr><th>Letter</th><th>Was</th>{CRITERIA.map((c) => <th key={c} title={CRITERION_LABEL[c]}>{CRITERION_LABEL[c]} <i>{WEIGHTS[c]}</i></th>)}<th>CSI</th><th>Pass</th></tr></thead>
                  <tbody>{b.letters.map((L) => { const x = done.letters[L]; return (
                    <tr key={L} data-pass={x.pass ? '1' : '0'}><th>{L}</th><td><b>{rv?.mapping?.[L] ?? (rv ? 'see key below' : 'key not uploaded')}</b></td>
                      {CRITERIA.map((c) => <td key={c} className="num" data-low={x.scores[c] < PASS.each ? '1' : '0'} title={x.notes?.[c] ?? ''}>{x.scores[c]}</td>)}
                      <td className="num"><b>{x.index.toFixed(1)}</b></td><td>{x.pass ? 'PASS' : `no${x.below.length ? ` (below ${PASS.each}: ${x.below.map((c) => CRITERION_LABEL[c]).join(', ')})` : ` (< ${PASS.overall})`}`}</td></tr>
                  ); })}</tbody></table>
                <p className="sw-small">Submitted {new Date(done.submitted_at).toLocaleString()} by {done.reviewer.name} · scores are final (write-once).{msg ? ` ${msg}` : ''}</p>
                {rv ? <details open={!rv.mapping}><summary>Key as written (source of truth{rv.mapping ? '; the “Was” column is read from it' : ''})</summary><pre className="sl-raw">{JSON.stringify(rv.key, null, 1)}</pre></details> : null}
                {rv?.level_per_letter ? <details><summary>Per-letter level match (sealed until now)</summary><pre className="sl-raw">{JSON.stringify(rv.level_per_letter, null, 1)}</pre></details> : null}
              </div>
            ) : (
              <>
                <div className="sl-form">
                  {b.letters.map((L) => {
                    const x = { ...emptyLetter(), ...(d[L] ?? {}) };
                    const p = csiPass(x.scores);
                    return (
                      <fieldset key={L} className="sl-letterform">
                        <legend><button type="button" className="sl-letter" aria-pressed={cur?.key === `b:${b.set_id}:${L}`} onClick={() => select(blindSrc(b, L))}>{L}</button> CSI <b className="num">{p.index == null ? '—' : p.index.toFixed(1)}</b>{p.pass == null ? <span> (rate all 8)</span> : <span data-pass={p.pass ? '1' : '0'}> {p.pass ? 'meets the pass rule' : 'below the pass rule'}</span>}</legend>
                        {CRITERIA.map((c) => (
                          <div key={c} className="sl-crit">
                            <label htmlFor={`sl-${b.set_id}-${L}-${c}`}>{CRITERION_LABEL[c]} <i>{WEIGHTS[c]}</i></label>
                            <input id={`sl-${b.set_id}-${L}-${c}`} type="number" inputMode="decimal" min={0} max={10} step={0.5} placeholder="0–10" value={x.scores[c] ?? ''}
                              onChange={(e) => { const raw = e.target.value; const n = raw === '' ? undefined : Math.max(0, Math.min(10, Math.round(Number(raw) * 2) / 2)); patch(b.set_id, L, (y) => { const s = { ...y.scores }; if (n == null || !Number.isFinite(n)) delete s[c]; else s[c] = n; return { ...y, scores: s }; }); }} />
                            <input type="text" aria-label={`${L} ${CRITERION_LABEL[c]} note`} placeholder="note" maxLength={600} value={x.notes[c] ?? ''} onChange={(e) => patch(b.set_id, L, (y) => ({ ...y, notes: { ...y.notes, [c]: e.target.value } }))} />
                          </div>
                        ))}
                        <div className="sl-devices">{DEVICES.map((dv) => <label key={dv}><input type="checkbox" checked={Boolean(x.listened_on[dv])} onChange={(e) => patch(b.set_id, L, (y) => ({ ...y, listened_on: { ...y.listened_on, [dv]: e.target.checked } }))} /> {dv}</label>)}</div>
                        <div className="sl-tc">
                          <button type="button" className="fg-btn sm" onClick={() => patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: [...y.timecoded_notes, { at: clock(el.current?.currentTime ?? 0), note: '' }] }))}>+ note at {clock(t)}</button>
                          {x.timecoded_notes.map((n, i) => (
                            <div key={i} className="sl-tcrow"><code>{n.at}</code><input type="text" aria-label={`${L} note at ${n.at}`} value={n.note} maxLength={400} onChange={(e) => patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: y.timecoded_notes.map((m, j) => (j === i ? { ...m, note: e.target.value } : m)) }))} />
                              <button type="button" className="fg-btn sm ghost" aria-label="Remove note" onClick={() => patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: y.timecoded_notes.filter((_, j) => j !== i) }))}>×</button></div>
                          ))}
                        </div>
                      </fieldset>
                    );
                  })}
                </div>
                <div className="sw-row sl-submit">
                  <span className="sw-small">Draft saved in this browser. Scores are yours only: nothing is pre-filled and nothing is sent until you submit.</span>
                  {!doc.can_submit ? <span className="sw-small">Submitting is for a staff admin.</span>
                    : confirm === b.set_id ? (<>
                      <b>Submit final scores for {b.letters.join('/')}? They can’t be changed after the key is revealed.</b>
                      <button type="button" className="fg-btn" disabled={busy} onClick={() => submit(b)}>{busy ? 'Submitting…' : 'Yes, submit and reveal'}</button>
                      <button type="button" className="fg-btn ghost" onClick={() => setConfirm(null)}>Cancel</button></>)
                      : <button type="button" className="fg-btn" disabled={!complete} title={complete ? '' : 'Rate all 8 criteria for every letter first'} onClick={() => setConfirm(b.set_id)}>Submit scores</button>}
                  {msg ? <em className="sl-err">{msg}</em> : null}
                </div>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
