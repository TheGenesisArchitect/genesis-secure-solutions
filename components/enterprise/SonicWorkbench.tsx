'use client';
// Sound Suite · Sonic Mastery workbench ("Soul in Sound", GEN-SWIS-LIVE-018 step A). One production at a time: the version
// rack (matched-loudness labels), a timeline lane for the selected version drawn from the producer's precomputed peaks,
// dialogue-line markers with their measured offsets, masking and ASR flags, music drops and the black-window silence, the
// workflow stage strip with each stage's evidence (or "no record yet"), and the contract events behind every number.
// Everything is read-only real data from private Blob; live vs replay is labelled per item; CSI stays null until a human
// scores it. Operator actions are local drafts only (nothing is submitted, queued or executed from the browser).
// Listen and score (SoundListen): every version plays in this room through one shared transport; blind sets are scored
// here and their keys revealed only after a staff admin submits.
// Presentation mode: never rendered and never fetched (EnterpriseWorld passes present; the API withholds as well).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { helixAsk } from '@/components/HelixDrawer';
import { SoundListen } from '@/components/enterprise/SoundListen';
import { freshness, type SwLine, type SwVersion, type Workbench, type WorkbenchIndex, type Mode } from '@/lib/sonic-workbench';

const API = '/api/console/sonicforge/workbench';
const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const h8 = (x?: string | null) => (x ? x.slice(0, 8) : '—');
const n = (v: number | null | undefined, d = 1, unit = '') => (v == null ? '—' : `${v.toFixed(d)}${unit}`);
const sign = (v: number) => (v > 0 ? `+${v}` : `${v}`);

function useJson<T>(url: string | null, ms: number) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setData(null); setErr(null);
    if (!url) return;
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) throw new Error(r.status === 401 ? 'signed out' : r.status === 404 || r.status === 503 ? 'no workbench yet' : `HTTP ${r.status}`);
        const j = (await r.json()) as T;
        if (alive) { setData(j); setErr(null); }
      } catch (e) { if (alive) setErr((e as Error).message); }   // keep the last snapshot; the freshness label says it failed
    };
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), ms);
    return () => { alive = false; clearInterval(t); };
  }, [url, ms]);
  return { data, err };
}

function ModeTag({ m }: { m: Mode | 'none' }) {
  return <span className="sw-mode" data-m={m}>{m === 'none' ? 'no record' : m === 'synthetic_fixture' ? 'synthetic' : m}</span>;
}

function lineFlags(l: SwLine) {
  const f: string[] = [];
  if (l.asr?.low) f.push(`ASR recall ${Math.round(l.asr.word_recall * 100)}%`);
  if (l.masking && !l.masking.music_absent && l.masking.dialogue_minus_music_1_4kHz_dB != null && l.masking.dialogue_minus_music_1_4kHz_dB < 6) f.push('music close in 1–4 kHz');
  if (l.offsets.residual_ms != null && Math.abs(l.offsets.residual_ms) >= 1) f.push(`unexplained ${l.offsets.residual_ms} ms`);
  return f;
}

type Draft = { proposal_id: string; status: 'draft_only'; base_revision: string | null; target_version: string; operations: { op: string; target_id: string; sample_range: [number, number] | null; before: unknown; after: unknown; reason: string }[]; approval_ref: null; created_at: string };

export function SonicWorkbench({ present }: { present: boolean }) {
  const idx = useJson<WorkbenchIndex>(present ? null : API, 120000);
  // deep link from the asset workstation: /console/enterprise/sound?p=<slug>&v=<version id>, read once on mount
  const [deep] = useState(() => { if (typeof window === 'undefined') return { p: null, v: null }; const q = new URLSearchParams(window.location.search); return { p: q.get('p'), v: q.get('v') }; });
  const [slug, setSlug] = useState<string | null>(deep.p);
  useEffect(() => { if (!slug && idx.data?.productions?.length) setSlug(idx.data.productions[0].slug); }, [idx.data, slug]);
  const wb = useJson<Workbench>(present || !slug ? null : `${API}?p=${encodeURIComponent(slug)}`, 60000);
  const [ver, setVer] = useState<string | null>(null);
  const [lineId, setLineId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [now, setNow] = useState(() => Date.now());
  // the listening rack's play-by-version, registered by SoundListen (one shared transport for the whole room)
  const playRef = useRef<((id: string) => void) | null>(null);
  const register = useCallback((fn: (id: string) => void) => { playRef.current = fn; }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  useEffect(() => { setVer(slug && slug === deep.p ? deep.v : null); setLineId(null); }, [slug, deep]);
  // local drafts survive a reload of this browser only; never sent anywhere
  useEffect(() => { try { setDrafts(JSON.parse(localStorage.getItem('sw.drafts') || '[]')); } catch { /* none */ } }, []);
  useEffect(() => { localStorage.setItem('sw.drafts', JSON.stringify(drafts.slice(-20))); }, [drafts]);

  const d = wb.data;
  const v: SwVersion | null = useMemo(() => (d ? d.versions.find((x) => x.id === (ver ?? d.selected)) ?? d.versions[d.versions.length - 1] ?? null : null), [d, ver]);
  const line = v?.lines.find((l) => l.id === lineId) ?? null;
  const fr = freshness(d?.generated_at, d?.stale_after_s, now, wb.err);
  const evs = useMemo(() => (d && v ? d.events.filter((e) => e.operation_label.startsWith(v.id + ' ') || e.operation_label.endsWith(` ${v.id}`) || e.operation_label.includes(` ${v.id} `)) : []), [d, v]);

  if (present) return null;
  if (!d) {
    return (
      <section className="fg-instrument" aria-label="Sonic Mastery workbench">
        <header><span className="fg-label">Sonic Mastery · workbench</span><span className="fg-label">{fr.label}</span></header>
        <div className="fg-well fg-pad"><p>{idx.err === 'no workbench yet' || wb.err === 'no workbench yet' ? 'No workbench published yet. The producer (mission-control sonic_workbench.py) has not uploaded one.' : idx.err ?? wb.err ?? 'Loading the workbench…'}</p></div>
      </section>
    );
  }

  const dur = v?.duration_s || 1;
  const pct = (t: number) => `${(t / dur) * 100}%`;
  const draftNote = (l: SwLine | null) => {
    if (!v) return;
    const id = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`);
    const op = l
      ? { op: 'add_note', target_id: `${v.id}:${l.id}`, sample_range: l.sample_range, before: null, after: 'listen: dialogue clarity under the score', reason: lineFlags(l).join('; ') || 'operator note' }
      : { op: 'request_variant', target_id: v.id, sample_range: null, before: null, after: 'variant from this base', reason: 'operator request' };
    setDrafts((x) => [...x, { proposal_id: id, status: 'draft_only', base_revision: v.timeline_sha256, target_version: v.id, operations: [op], approval_ref: null, created_at: new Date().toISOString() }]);
  };

  return (
    <section className="fg-instrument sw-room" aria-label="Sonic Mastery workbench">
      <header>
        <span className="fg-label">Sonic Mastery · Soul in Sound · {d.production.title}</span>
        <span className={`fg-lamp sm ${fr.state === 'fresh' ? '' : 'dim'}`} data-s={fr.state === 'fresh' ? 'operational' : fr.state} role="status"><i aria-hidden />{fr.label}</span>
      </header>
      <div className="fg-well fg-pad sw-body">
        <div className="sw-row">
          {(idx.data?.productions.length ?? 0) > 1 ? (<>
            <label className="fg-label" htmlFor="sw-prod">Production</label>
            <select id="sw-prod" className="sf-select" value={slug ?? ''} onChange={(e) => setSlug(e.target.value)}>
              {idx.data!.productions.map((p) => <option key={p.slug} value={p.slug}>{p.title}</option>)}
            </select></>) : null}
          <span className="sw-legend"><ModeTag m="live" /> measured by the producer run · <ModeTag m="replay" /> existing report ingested · CSI <b>pending</b> (human only)</span>
        </div>

        {slug ? <SoundListen slug={slug} pending={d.versions.filter((x) => x.csi == null).map((x) => x.id)} register={register} /> : null}

        {/* operator 2026-12-10: listening comes first; the engineering instruments fold away (one click to open) */}
        <details className="sw-eng">
        <summary>Engineering details · stages, measurements, lint, drafts</summary>
        <ol className="sw-stages" aria-label="Workflow stages">
          {d.stages.map((s) => (
            <li key={s.id} data-s={s.status}>
              <b>{s.label}</b>
              <span>{s.status === 'evidence' ? 'evidence' : s.status === 'needs_operator' ? 'needs operator' : 'no record yet'}</span>
              <em>{s.note}</em>
              {s.evidence.filter(Boolean).map((e) => <code key={e!.ref} title={`${e!.ref} sha256 ${e!.sha256}`}>{e!.ref.split('/').pop()} · {h8(e!.sha256)}</code>)}
            </li>
          ))}
        </ol>

        <div className="sw-rack" role="radiogroup" aria-label="Versions">
          {d.versions.map((x) => {
            const g = x.match.gain_db;
            return (
              <div key={x.id} className="sw-vwrap">
              <button type="button" role="radio" aria-checked={x.id === v?.id} className="sw-ver" onClick={() => { setVer(x.id); setLineId(null); }}>
                <b>{x.id}</b>
                <span className="num">{n(x.loudness?.I_LUFS, 1, ' LUFS')} · {n(x.loudness?.TP_dBTP, 1, ' dBTP')}</span>
                <span className="num">{x.match.reference === x.id ? 'reference level' : g == null ? 'no match data' : `${sign(g)} dB to match${x.match.within_tol ? '' : ' (outside ±0.5 LU)'}`}</span>
                <span>{x.lint ? (x.lint.blocked ? 'lint BLOCKED' : `lint ok · ${x.lint.findings.length} warn`) : 'no lint'} · mono {n(x.mono?.fold_loss_dB, 1, ' dB')}</span>
                <span><ModeTag m={x.checks?.mode ?? 'none'} /> CSI pending</span>
              </button>
              <button type="button" className="fg-btn sm sw-play" aria-label={`Play ${x.id} in the Sound Suite player`} onClick={() => { setVer(x.id); playRef.current?.(x.id); }}>▶ Play</button>
              </div>
            );
          })}
        </div>

        {v ? (<>
          <div className="sw-lane" aria-label={`Timeline of ${v.id}`}>
            <div className="sw-axis">{Array.from({ length: Math.floor(dur / 10) + 1 }, (_, i) => <span key={i} style={{ left: pct(i * 10) }}>{i * 10}s</span>)}</div>
            {(['mix', 'dialogue', 'music'] as const).map((k) => {
              const p = v.peaks[k]; if (!p) return null;
              const w = p.length;
              return (
                <div key={k} className="sw-track" data-k={k}>
                  <span className="fg-label">{k}</span>
                  <svg viewBox={`0 0 ${w} 100`} preserveAspectRatio="none" aria-hidden>
                    <path d={p.map((y, i) => `M${i} ${50 - y / 2}V${50 + y / 2}`).join('')} />
                  </svg>
                </div>
              );
            })}
            <div className="sw-over">
              {v.black_window_s ? <i className="sw-black" style={{ left: pct(v.black_window_s[0]), width: pct(v.black_window_s[1] - v.black_window_s[0]) }} title="black before the button line" /> : null}
              {v.black_silence?.spans.map((s) => <i key={s[0]} className="sw-sil" style={{ left: pct(s[0]), width: pct(s[1] - s[0]) }} title={`true silence ${s[0]}–${s[1]} s (max ${s[2]} dBFS, 50 ms RMS)`} />)}
              {v.one_score?.drops.map((x) => <i key={x.at_s} className="sw-drop" data-planned={x.planned ? '1' : '0'} style={{ left: pct(x.at_s) }} title={`music drop ≥ 8 dB at ${x.at_s} s: ${x.why}`} />)}
              {v.lint?.findings.filter((f) => f.at != null).map((f, i) => <i key={i} className="sw-lint" style={{ left: pct(f.at!) }} title={`${f.rule} ${f.level}: ${f.event}`} />)}
              {v.lines.map((l) => {
                const fl = lineFlags(l);
                return (
                  <button key={l.id} type="button" className="sw-line" data-flag={fl.length ? '1' : '0'} aria-pressed={l.id === lineId} style={{ left: pct(l.start_s), width: pct(l.end_s - l.start_s) }}
                    onClick={() => setLineId(l.id === lineId ? null : l.id)} title={`${l.id} ${fmt(l.start_s)}${fl.length ? ' · ' + fl.join(' · ') : ''}`}>{l.id}</button>
                );
              })}
            </div>
          </div>

          <div className="sw-flags">
            {v.one_score?.drops.filter((x) => !x.planned).map((x) => <span key={x.at_s} className="sw-flag" data-k="drop">Unexplained music drop at {x.at_s} s: listen</span>)}
            {v.black_silence ? <span className="sw-flag" data-k={v.black_silence.true_silence_s < 0.5 ? 'sil' : 'ok'}>Black before the button: {v.black_silence.true_silence_s} s true silence in {v.black_silence.window_s[0]}–{v.black_silence.window_s[1]} s · {v.black_silence.verdict}</span> : null}
            {v.lines.filter((l) => l.asr?.low).map((l) => <span key={l.id} className="sw-flag" data-k="asr">{l.id} ASR recall {Math.round(l.asr!.word_recall * 100)}% <ModeTag m={l.asr!.mode} /></span>)}
            {d.conflicts.filter((c) => c.version === v.id).map((c) => <span key={c.what} className="sw-flag" data-k="conf">{c.what}: {c.values.map((x) => `${x.value_dB} dB (${x.status})`).join(' vs ')}</span>)}
          </div>

          <div className="sw-split">
            <div className="sw-insp" aria-live="polite">
              {line ? (<>
                <div className="sw-ihead"><b>{line.id}</b> <span>{line.label}</span></div>
                <table className="sw-kv"><tbody>
                  <tr><th>Rendered</th><td className="num">{line.start_s}–{line.end_s} s · frames [{line.frame_range.join(', ')}) · samples [{line.sample_range.join(', ')}) @ 48 kHz</td></tr>
                  <tr><th>Source</th><td>{line.source.film_in_s != null ? `film ${line.source.film_in_s}–${line.source.film_out_s} s` : '—'} · {line.source.cleaned ? 'cleaned' : 'original'} · <code>{h8(line.source.sha256)}</code></td></tr>
                  <tr><th>Placement</th><td className="num">{line.offsets.audio_placement_s ?? '—'} s (corr {line.offsets.audio_corr ?? '—'}) · {v.offset_methods.audio_corr.resolution_note}</td></tr>
                  <tr><th>Picture lock</th><td className="num">{line.offsets.picture_lock_ms == null ? `not moved${line.offsets.picture_note ? ` (${line.offsets.picture_note})` : ` (${line.offsets.picture_probes ?? 0} probes matched)`}` : `${sign(line.offsets.picture_lock_ms)} ms (${line.offsets.picture_probes} probes; ±1 frame = ${v.offset_methods.picture_lock.resolution_ms} ms)`}</td></tr>
                  <tr><th>Filter delay</th><td className="num">{line.offsets.filter_delay_comp_ms ? `${line.offsets.filter_delay_comp_ms} ms compensated as a source trim` : 'none'}</td></tr>
                  <tr><th>Program shift</th><td className="num">{line.offsets.program_shift_ms} ms (whole program)</td></tr>
                  <tr><th>Residual</th><td className="num">{line.offsets.residual_ms == null ? `— (${line.offsets.join})` : `${line.offsets.residual_ms} ms unexplained`}</td></tr>
                  <tr><th>1–4 kHz</th><td className="num">{line.masking?.music_absent ? 'no music under the line' : line.masking ? `dialogue leads music by ${n(line.masking.dialogue_minus_music_1_4kHz_dB, 1, ' dB')} · music over dialogue broadband ${n(line.masking.music_over_dialogue_broadband_dB, 1, ' dB')}` : '—'}</td></tr>
                  <tr><th>ASR recall</th><td className="num">{line.asr ? <>{Math.round(line.asr.word_recall * 100)}% <ModeTag m={line.asr.mode} /></> : 'no ASR run for this version'}</td></tr>
                </tbody></table>
                <p className="sw-small">Proxies, not grades: 1–4 kHz band power is competition, not intelligibility; ASR recall is a stand-in for transcription accuracy. Human listening decides. Device latency is a local monitoring preference and never moves source, placement or master.</p>
                <div className="sw-row">
                  <button type="button" className="fg-btn sm" onClick={() => helixAsk({ question: `What should I listen for on ${line.id} of ${v.id}?`, context: `Sound Suite Sonic Mastery workbench, ${d.production.title} ${v.id}, line ${line.id} (${line.start_s}–${line.end_s} s): ${lineFlags(line).join('; ') || 'no flags'}` })}>Ask Helix about this line</button>
                  <button type="button" className="fg-btn sm" onClick={() => draftNote(line)}>Draft a note (local)</button>
                </div>
              </>) : <p>Select a line marker to see its source, placement, picture-lock move, filter delay, program shift and residual, with the 1–4 kHz margin and ASR recall. {v.lines.filter((l) => l.offsets.residual_ms === 0).length} of {v.lines.length} lines are fully explained (residual 0 ms).</p>}
            </div>

            <div className="sw-feed">
              <span className="fg-label">Engineering feed · {v.id} · contract events</span>
              <ul>
                {evs.map((e) => (
                  <li key={e.event_id} data-k={e.kind}>
                    <span className="sw-k">{e.kind.replace('operation.', '')}</span> <ModeTag m={e.mode} />
                    <b>{e.tool.id}</b> <span>{e.safe_summary}</span>
                    <em className="num">{e.attempt_id ?? 'no attempt'} · #{e.cursor ?? '—'}{e.elapsed_ms != null ? ` · ${(e.elapsed_ms / 1000).toFixed(1)} s` : ''}{e.exit_code != null ? ` · exit ${e.exit_code}` : ''}{e.evidence_refs[0] ? ` · ${h8(e.evidence_refs[0].sha256)}` : ''}</em>
                  </li>
                ))}
                {!evs.length ? <li>No events recorded for this version.</li> : null}
              </ul>
            </div>
          </div>

          <div className="sw-drafts">
            <div className="sw-row"><span className="fg-label">Operator drafts · local only, not submitted</span>
              <button type="button" className="fg-btn sm" onClick={() => draftNote(null)}>Draft a variant request</button>
              {drafts.length ? <button type="button" className="fg-btn sm ghost" onClick={() => setDrafts([])}>Clear drafts</button> : null}</div>
            {drafts.length ? <ul>{drafts.map((x) => <li key={x.proposal_id}><code>{x.status}</code> {x.target_version} · {x.operations[0].op} {x.operations[0].target_id} · base {h8(x.base_revision)} · {x.operations[0].reason}</li>)}</ul>
              : <p className="sw-small">Drafts follow the proposal contract (typed operation, base revision, sample range) and stay in this browser. Submitting needs the signed write boundary (not built): nothing is queued, rendered or executed from here.</p>}
          </div>
        </>) : <p>No versions in this workbench.</p>}
        </details>
      </div>
    </section>
  );
}
