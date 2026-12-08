'use client';
// Editorial Bridge · first vertical slice (P015-EDITORIAL-ROOM). Read-only view of the SYNTHETIC fixture run from
// genovus-editorial-bridge: intake manifest, scene/take bins, the cut as a strip, version-pinned continuity issues,
// the measured OTIO/FCP7 XML/CMX EDL round trip and the slice requests that would go to a DIT. Premiere stays
// authoritative; nothing here has been imported into Premiere. Styling reuses FORGED classes plus inline styles.
import { useState, type CSSProperties } from 'react';
import { EDITORIAL_FIXTURE as F, type Decision, type EdIssue } from '@/lib/editorial-fixture';

const DECISION_LAMP: Record<Decision, string> = { keep: 'operational', 'must-fix': 'blocked', 'editor-fix': 'validating', 'Genovus-fix': 'integrated' };
const DECISION_COPY: Record<Decision, string> = {
  keep: 'Keep as cut', 'must-fix': 'Must fix before delivery', 'editor-fix': 'Editor fixes in Premiere', 'Genovus-fix': 'Genovus fixes from originals',
};
const FORMAT_NAME: Record<string, string> = { otio_json: 'OTIO (native JSON)', fcp_xml: 'FCP7 XML', cmx_3600: 'CMX 3600 EDL' };
const pct = (f: number) => `${(f / F.timeline.total_frames) * 100}%`;
const detected = (i: EdIssue) => i.origin.startsWith('detected');
const mono: CSSProperties = { fontFamily: 'var(--mono, ui-monospace, monospace)', fontSize: 12 };

export function EditorialBridge({ present }: { present: boolean }) {
  const [sel, setSel] = useState<string | null>(null);
  const issues = F.continuity.issues;
  const cur = issues.find((i) => i.id === sel) ?? null;
  const pick = (id: string) => setSel((s) => (s === id ? null : id));
  // Presentation shows at most 8 hex characters of any hash (media ids are a sha prefix too) and no hash in titles.
  const hash = (h: string | null | undefined) => (!h ? '—' : present ? h.slice(0, 8) : h.slice(0, 16));
  const mid = (m: string | null | undefined) => (!m ? 'not in delivery' : present ? `gm_${m.slice(3, 11)}` : m);
  const full = (h: string | null | undefined) => (present || !h ? undefined : h);
  const tl = F.timeline;
  const pairs = new Map(F.intake.proxy_map.pairs.map((p) => [p.media_id, p]));

  return (
    <>
      <div role="note" className="fg-well fg-pad" style={{ borderLeft: '3px solid var(--warning)', marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: '6px 18px', alignItems: 'center' }}>
        <span className="fg-label" style={{ color: 'var(--warning)' }}>SYNTHETIC FIXTURE · no client media · Premiere stays authoritative</span>
        <p style={{ fontSize: 13 }}>Generated test media and a made-up cut, faults and review decisions. Read-only. Nothing here has been imported into or tested in Premiere.</p>
        {!present ? <span className="fg-label">source: {F.source.repo} @ {F.source.commit} · {F.source.run}</span> : null}
      </div>

      {/* The cut */}
      <section className="fg-instrument" aria-labelledby="ed-cut">
        <header><span className="fg-label" id="ed-cut">Cut · {F.version_pin.cut_version} · {tl.clips.length} events · {tl.total_frames} frames at {tl.rate}</span>
          <span className="fg-label">pinned to {F.version_pin.cut} · sha {hash(F.version_pin.otio_sha256)}</span></header>
        <div className="fg-well fg-pad" style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', ...mono, color: 'var(--muted)' }}><span>{tl.record_start_tc}</span><span>record TC · [in, out)</span><span>{tl.end_tc}</span></div>
          <div role="group" aria-label={`Timeline strip of ${tl.clips.length} clips; issue markers below are buttons`} style={{ position: 'relative', height: 62, background: '#0a1117', border: '1px solid #1f2b33', borderRadius: 3 }}>
            {tl.clips.map((c) => (
              <div key={c.event} title={`${c.event} · ${c.name} · ${c.rec_tc_in}–${c.rec_tc_out}`}
                style={{ position: 'absolute', top: 4, bottom: 4, left: pct(c.rec_in), width: pct(c.dur), padding: '3px 4px', overflow: 'hidden',
                  border: `1px ${c.offline ? 'dashed var(--failure)' : 'solid #4b6b80'}`, borderRadius: 2,
                  background: c.offline ? 'repeating-linear-gradient(135deg,#2a1515 0 6px,#140b0b 6px 12px)' : '#132b3a', color: '#cfe0ea', fontSize: 11, lineHeight: 1.2 }}>
                <b style={{ display: 'block', whiteSpace: 'nowrap' }}>{c.event}</b>
                {c.dur >= 20 ? <span style={{ whiteSpace: 'nowrap', color: '#9fb6c4' }}>{c.name.split('_').slice(1).join(' ')}{c.speed !== 1 ? ` · ${c.speed}x` : ''}{c.offline ? ' · OFFLINE' : ''}</span> : null}
              </div>
            ))}
            {tl.transitions.map((t) => (
              <div key={t.at} aria-hidden title={`${t.name} [${t.in}, ${t.out})`} style={{ position: 'absolute', top: 0, bottom: 0, left: pct(t.in), width: pct(t.out - t.in), background: 'linear-gradient(90deg,transparent,#93B9DB55,transparent)', pointerEvents: 'none' }} />
            ))}
          </div>
          <div role="group" aria-label="Continuity issue markers" style={{ position: 'relative', height: 30 }}>
            {issues.map((i, k) => (
              <button key={i.id} type="button" aria-pressed={sel === i.id} onClick={() => pick(i.id)}
                aria-label={`${i.id} ${i.kind.replace('_', ' ')}, record ${i.record.tc_in} to ${i.record.tc_out_exclusive} exclusive, decision ${i.decision}`}
                style={{ position: 'absolute', left: pct(i.record.in), width: `max(14px, ${pct(i.record.out - i.record.in)})`, top: k % 2 ? 15 : 0, height: 14, padding: 0, cursor: 'pointer',
                  border: `1px solid ${sel === i.id ? 'var(--focus)' : detected(i) ? '#c0716b' : '#b49a62'}`, borderRadius: 2,
                  background: sel === i.id ? 'var(--amber)' : detected(i) ? '#5a2723' : '#4a3d22', color: '#fff', font: '600 9px var(--mono, ui-monospace)' }}>
                {i.id.slice(3)}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12, color: 'var(--muted)' }}>
            <span><i style={{ display: 'inline-block', width: 10, height: 10, background: '#5a2723', border: '1px solid #c0716b', marginRight: 6 }} />detector</span>
            <span><i style={{ display: 'inline-block', width: 10, height: 10, background: '#4a3d22', border: '1px solid #b49a62', marginRight: 6 }} />reviewer note (no detector)</span>
            <span><i style={{ display: 'inline-block', width: 10, height: 10, border: '1px dashed var(--failure)', marginRight: 6 }} />offline media</span>
            <span>shaded band: {tl.transitions.map((t) => `${t.name} [${t.in}, ${t.out})`).join(', ')}</span>
            {tl.markers.filter((m) => m.name.startsWith('EDITOR')).map((m) => <span key={m.name}>editor marker “{m.name.replace('EDITOR: ', '')}” at {m.tc_in}</span>)}
          </div>
          <div aria-live="polite" style={{ borderTop: '1px solid #26323b', paddingTop: 8, minHeight: 40 }}>
            {cur ? (
              <p style={{ fontSize: 13 }}><b style={{ color: 'var(--text)' }}>{cur.id} · {cur.kind.replace('_', ' ')}</b> on event {cur.event} ({cur.clip}) · record [{cur.record.in}, {cur.record.out}) = {cur.record.tc_in} to {cur.record.tc_out_exclusive} (last frame {cur.record.tc_last_frame_inclusive}) · {DECISION_COPY[cur.decision]}</p>
            ) : <p style={{ fontSize: 13 }}>Select an issue marker or an issue below to highlight it on the cut.</p>}
          </div>
        </div>
      </section>

      {/* Continuity issues */}
      <section className="fg-instrument" aria-labelledby="ed-issues">
        <header><span className="fg-label" id="ed-issues">Continuity issues · {issues.length}</span><span className="fg-label">{F.continuity.range_convention}</span></header>
        <div className="fg-well" style={{ overflowX: 'auto' }}>
          <table className="fg-table">
            <thead><tr><th scope="col">Issue</th><th scope="col">Source</th><th scope="col">Record [in, out)</th><th scope="col">Source frames consumed</th><th scope="col">Handles</th><th scope="col">Decision</th></tr></thead>
            <tbody>
              {issues.map((i) => (
                <tr key={i.id} style={sel === i.id ? { background: '#2a2219' } : undefined}>
                  <td>
                    <button type="button" className="fg-btn sm" aria-pressed={sel === i.id} onClick={() => pick(i.id)} aria-label={`Highlight ${i.id} on the cut`} style={sel === i.id ? { borderColor: 'var(--focus)' } : undefined}>{i.id}</button>
                    <b style={{ marginTop: 6 }}>{i.kind.replace('_', ' ')} · event {i.event}</b><span>{i.clip}{i.media_id ? '' : ' (not in delivery)'}</span>
                    <span style={{ display: 'block' }}>{i.note}</span>
                  </td>
                  <td><span className={`fg-lvl`} data-l={detected(i) ? 'verified' : 'published'}>{detected(i) ? 'detector' : 'reviewer note'}</span><span style={{ display: 'block', marginTop: 4 }}>{detected(i) ? i.origin.replace('detected:', '') : 'registered only, no detector'}</span></td>
                  <td className="num">[{i.record.in}, {i.record.out}) · {i.record.duration}f<span style={{ display: 'block' }}>{i.record.tc_in} → {i.record.tc_out_exclusive}</span></td>
                  <td className="num">[{i.source_consumed.in}, {i.source_consumed.out}){i.speed !== 1 ? ` · speed ${i.speed}x` : ''}<span style={{ display: 'block' }}>{i.source_consumed.tc_in} → {i.source_consumed.tc_out_exclusive}</span></td>
                  <td className="num">{i.handles}f</td>
                  <td><span className="fg-lamp sm" data-s={DECISION_LAMP[i.decision]}><i aria-hidden />{i.decision}</span><span style={{ display: 'block', marginTop: 4 }}>{DECISION_COPY[i.decision]}{!present ? ` · decided by ${i.decided_by}` : ''}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fg-pad" style={{ fontSize: 12 }}>Detectors read timeline data only (no picture analysis): {Object.entries(F.continuity.detectors).map(([k, v]) => `${k.replace('_', ' ')} = ${v}`).join(' · ')}. Prop and grade continuity are reviewer notes registered by hand.</p>
        </div>
      </section>

      {/* Intake */}
      <section className="fg-instrument" aria-labelledby="ed-intake">
        <header><span className="fg-label" id="ed-intake">Intake manifest · {F.intake.media.length} originals</span><span className="fg-label">{F.intake.proxy_map.immutable ? 'proxy ↔ original map is immutable' : ''}</span></header>
        <div className="fg-well" style={{ overflowX: 'auto' }}>
          <table className="fg-table">
            <thead><tr><th scope="col">Media</th><th scope="col">Codec / bit depth</th><th scope="col">Timebase · start TC</th><th scope="col">Original sha256</th><th scope="col">Proxy ↔ original</th></tr></thead>
            <tbody>
              {F.intake.media.map((m) => {
                const p = pairs.get(m.media_id);
                return (
                  <tr key={m.media_id}>
                    <td><b>{m.filename}</b><span style={mono}>{mid(m.media_id)} · reel {m.reel} · SC{m.slate.scene} TK{m.slate.take}</span></td>
                    <td>{m.video.codec} {m.video.profile ?? ''}<span style={{ display: 'block' }}>{m.video.width}×{m.video.height} · {m.video.bit_depth}-bit · {m.audio_tracks.length} audio tracks</span></td>
                    <td className="num">{(m.timebase.num / m.timebase.den).toFixed(3)}{m.timebase.drop_frame ? ' DF' : ' NDF'}<span style={{ display: 'block' }}>{m.timebase.start_tc}</span></td>
                    <td className="num" title={full(m.sha256)}>{hash(m.sha256)}</td>
                    <td><span style={{ ...mono, display: 'block' }} title={full(p?.proxy_sha256)}>{m.proxy.filename} · {m.proxy.width}×{m.proxy.height} · sha {hash(p?.proxy_sha256 ?? m.proxy.sha256)}</span><span>→ original sha {hash(p?.original_sha256)}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="fg-pad" style={{ fontSize: 12 }}>{F.intake.proxy_map.rule}. Originals policy: {F.intake.media[0]?.policy}.</p>
        </div>
      </section>

      {/* Bins */}
      <section className="fg-instrument" aria-labelledby="ed-bins">
        <header><span className="fg-label" id="ed-bins">Bins · scene / take</span><span className="fg-label">filename slates · heuristic-v0 · no OCR</span></header>
        <div className="fg-well">
          {Object.entries(F.bins.scenes).map(([scene, takes]) => (
            <div key={scene} className="fg-line">
              <span className="fg-label" style={{ minWidth: 48 }}>{scene}</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {Object.entries(takes).flatMap(([take, entries]) => entries.map((e) => (
                  <div key={e.media_id} style={{ border: '1px solid #2f4a5c', borderRadius: 3, padding: '6px 10px', background: '#0f2230', minWidth: 200 }}>
                    <b>{take} · {e.filename}</b>
                    <span>{e.visual_category.suggestion} · confidence {e.visual_category.confidence.toFixed(2)}</span>
                    {e.visual_category.needs_review ? <span className="fg-lamp sm" data-s="validating"><i aria-hidden />needs review</span> : <span className="fg-lamp sm" data-s="operational"><i aria-hidden />above {F.bins.needs_review_below}</span>}
                    {!present && e.visual_category.features ? <span style={mono}>{Object.entries(e.visual_category.features).map(([k, v]) => `${k} ${v}`).join(' · ')}</span> : null}
                  </div>
                )))}
              </div>
            </div>
          ))}
          <p className="fg-pad" style={{ fontSize: 12 }}>Bins from {F.bins.bin_source}. Categories are suggestions from {F.bins.category_method}; anything below {F.bins.needs_review_below} confidence needs a person to look.</p>
        </div>
      </section>

      {/* Round trip */}
      <section className="fg-instrument" aria-labelledby="ed-rt">
        <header><span className="fg-label" id="ed-rt">Round trip · OTIO write → read, measured</span><span className="fg-label">not imported into Premiere</span></header>
        <div className="fg-well">
          {Object.entries(F.roundtrip.formats).map(([k, f]) => (
            <div key={k} className="fg-pad" style={{ borderTop: '1px solid #26323b' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginBottom: 6 }}>
                <b>{FORMAT_NAME[k] ?? k}</b>
                <span className="fg-lamp sm" data-s={f.diff.lost.length === 0 && f.diff.changed.length === 0 ? 'operational' : f.diff.equal_on_survivable ? 'validating' : 'blocked'}><i aria-hidden />
                  {f.diff.lost.length === 0 && f.diff.changed.length === 0 ? 'lossless' : `${f.diff.lost.length} lost · ${f.diff.changed.length} changed`}</span>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>{f.diff.equal_on_survivable ? 'cut timing identical on what survives' : 'cut timing differs on read-back'}</span>
              </div>
              <div className="fg-grid2">
                <div><span className="fg-label">Kept</span><ul className="fg-ev">{f.diff.survived.length ? f.diff.survived.map((s) => <li key={s}>{s}</li>) : <li>Nothing verified as surviving unchanged.</li>}</ul></div>
                <div><span className="fg-label">Lost / changed</span><ul className="fg-ev">
                  {f.diff.lost.map((s) => <li key={s}>{s}</li>)}
                  {f.diff.changed.map((c, n) => <li key={n}>{typeof c.note === 'string' ? c.note : `clip ${String(c.clip ?? '?')}: ${Object.keys((c.diff as Record<string, unknown>) ?? {}).join(', ')} differ`}</li>)}
                  {!f.diff.lost.length && !f.diff.changed.length ? <li>None measured.</li> : null}
                </ul></div>
              </div>
              {f.documented_untested_limits.length ? <p style={{ fontSize: 12, marginTop: 6 }}><em>Documented, not tested here:</em> {f.documented_untested_limits.join(' · ')}</p> : null}
            </div>
          ))}
          <p className="fg-pad" style={{ fontSize: 12, borderTop: '1px solid #26323b' }}>A loss can come from the OTIO reader as well as the format. OpenTimelineIO {F.roundtrip.adapters.opentimelineio}; adapters {F.roundtrip.adapters.available.join(', ')}.</p>
          {!present ? (
            <div className="fg-pad" style={{ borderTop: '1px solid #26323b' }}><span className="fg-label">Injected faults (fixture internals)</span>
              <ul className="fg-ev">{F.roundtrip.injected_faults.map((x) => <li key={x.kind}><b>{x.kind}</b> · event {x.event} · {x.note}</li>)}</ul></div>
          ) : null}
        </div>
      </section>

      {/* Slice requests */}
      <section className="fg-instrument" aria-labelledby="ed-slices">
        <header><span className="fg-label" id="ed-slices">Slice requests · {F.slices.requests.length} for {F.slices.requested_for_decisions.join(' + ')}</span><span className="fg-label">no DIT exists for this test</span></header>
        <div className="fg-well">
          {F.slices.requests.map((r) => {
            const w = r.source_frames_with_handles;
            const short = (r.handles.head_shortfall ?? 0) + (r.handles.tail_shortfall ?? 0);
            return (
              <div key={r.request_id} className="fg-line">
                <span className="fg-lamp sm" data-s={r.media_id ? DECISION_LAMP[r.decision] : 'blocked'}><i aria-hidden />{r.request_id}</span>
                <div>
                  <b>{r.clip_name} · for {r.issue_id} ({r.decision})</b>
                  <span>{r.reason}</span>
                  <span className="num">source [{r.source_frames.in}, {r.source_frames.out}) {r.source_frames.tc_in} → {r.source_frames.tc_out_exclusive}
                    {w ? ` · with handles [${w.in}, ${w.out}) ${w.tc_in} → ${w.tc_out_exclusive}` : ''}</span>
                  <span>Handles requested {r.handles.requested_handles}f{r.handles.head_handle != null ? ` · head ${r.handles.head_handle}f, tail ${r.handles.tail_handle}f` : ''}{short ? ` · shortfall ${r.handles.head_shortfall}f head / ${r.handles.tail_shortfall}f tail (media ends)` : ''}{r.handles.note ? ` · ${r.handles.note}` : ''}</span>
                  {r.video ? <span>{r.video.codec} {r.video.profile ?? ''} · {r.video.bit_depth}-bit · {r.audio_tracks?.length ?? 0} audio tracks · {r.delivery?.transcode}</span> : <span style={{ color: 'var(--failure)' }}>{r.status}</span>}
                  {r.original_sha256 ? <span className="num" title={full(r.original_sha256)}>original sha {hash(r.original_sha256)} · {r.delivery?.verify}</span> : null}
                </div>
              </div>
            );
          })}
          <p className="fg-pad" style={{ fontSize: 12 }}>{F.slices.label}. Requests are a manifest only: there is no transfer or verification loop yet. Manifest sha {hash(F.slices.requests_sha256)}.</p>
        </div>
      </section>
    </>
  );
}
