'use client';
// Presentation set (staff): what a shared screen shows. Everything is shown by default (real names included); the
// operator hides productions, assets, field groups and workstation windows, switches a production to its alias, and
// turns internal categories on (they start hidden). Named sets are saved per operator in private storage
// (/api/console/present-sets); one is active. The server applies the active set, so hidden things never reach the
// screen. In presentation mode the same panel opens as an overlay from the keyboard (Shift+P), on the operator's own
// screen: it loads only when opened, because it lists every production by name.
import { useCallback, useEffect, useState } from 'react';
import { ASSET_LABEL, FIELD_GROUPS, FIELD_LABEL, INTERNAL, INTERNAL_LABEL, WINDOWS, WINDOW_LABEL, newSet, type PresentSet, type PresentSetsDoc } from '@/lib/present-sets';

type Prod = { slug: string; title: string; client: string; accent: string | null; alias: string | null; approved: boolean; assets: string[]; surprise: string[] };
const API = '/api/console/present-sets';
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'set';
const tog = <T,>(xs: T[], x: T, on: boolean) => (on ? (xs.includes(x) ? xs : [...xs, x]) : xs.filter((y) => y !== x));
export const PRESENT_SET_CHANGED = 'genovus:present-set-changed';

function Toggle({ on, label, onChange, warn, words = ['Show', 'Hide'] }: { on: boolean; label: string; onChange: (v: boolean) => void; warn?: boolean; words?: [string, string] }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`ps-tog ${on ? 'on' : ''} ${warn ? 'warn' : ''}`} onClick={() => onChange(!on)}>
      <i aria-hidden /><span>{label}</span><em>{on ? words[0] : words[1]}</em>
    </button>
  );
}

export function PresentationSets({ overlay = false, onClose }: { overlay?: boolean; onClose?: () => void }) {
  const [doc, setDoc] = useState<PresentSetsDoc | null>(null);
  const [prods, setProds] = useState<Prod[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch(API, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 401 ? 'signed out' : `HTTP ${r.status}`);
      const j = (await r.json()) as { doc: PresentSetsDoc; productions: Prod[] };
      setDoc(j.doc); setProds(j.productions);
      setSel((s) => (s && j.doc.sets.some((x) => x.id === s) ? s : j.doc.active ?? j.doc.sets[0]?.id ?? null));
      setMsg(null);
    } catch (e) { setMsg(`Could not read presentation sets (${(e as Error).message}).`); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async (next: PresentSetsDoc) => {
    setBusy(true); setDoc(next);
    try {
      const r = await fetch(API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) });
      const j = (await r.json()) as { doc?: PresentSetsDoc; error?: string };
      if (r.status === 409 && j.doc) { setDoc(j.doc); setMsg('Changed elsewhere (another tab or Helix): reloaded the saved sets.'); return; }
      if (!r.ok || !j.doc) throw new Error(j.error ?? `HTTP ${r.status}`);
      setDoc(j.doc); setMsg(null);
      window.dispatchEvent(new CustomEvent(PRESENT_SET_CHANGED));   // the presentation view refetches now, not on the next poll
    } catch (e) { setMsg(`Not saved: ${(e as Error).message}. The shared screen still shows the last saved set.`); void load(); }
    finally { setBusy(false); }
  };
  // Helix or an eye control changed the set: show the saved state
  useEffect(() => { const on = () => void load(); window.addEventListener(PRESENT_SET_CHANGED + ':remote', on); return () => window.removeEventListener(PRESENT_SET_CHANGED + ':remote', on); }, [load]);
  const edit = (fn: (s: PresentSet) => PresentSet) => {
    if (!doc || !sel) return;
    void save({ ...doc, sets: doc.sets.map((s) => (s.id === sel ? { ...fn(s), updated_at: new Date().toISOString() } : s)) });
  };

  const head = <span className="fg-label">Presentation set{overlay ? ' · only on your screen while you choose' : ''}</span>;
  if (!doc) return <details className={`ps ${overlay ? 'ps-overlay' : ''}`} open><summary>{head}</summary><p className="fg-pad">{msg ?? 'Loading…'}</p></details>;
  const set = doc.sets.find((s) => s.id === sel) ?? null;
  const active = doc.sets.find((s) => s.id === doc.active) ?? null;
  const create = () => {
    const n = name.trim(); if (!n) return;
    let id = slugify(n); while (doc.sets.some((s) => s.id === id)) id = `${slugify(n).slice(0, 26)}-${Math.random().toString(36).slice(2, 5)}`;
    setName(''); setSel(id);
    void save({ ...doc, sets: [...doc.sets, newSet(id, n)] });
  };
  const shownByName = (p: Prod) => set && !set.hide.productions.includes(p.slug) && !set.alias.includes(p.slug);

  return (
    <details className={`ps ${overlay ? 'ps-overlay' : ''}`} open role={overlay ? 'dialog' : undefined} aria-label="Presentation set">
      <summary>
        {head}
        <span className="ps-active">{active ? <>Active: <b>{active.name}</b></> : <>No active set · everything is shown, internal details hidden</>}</span>
        {overlay ? <button type="button" className="fg-btn sm" onClick={(e) => { e.preventDefault(); onClose?.(); }}>Close (Esc)</button> : null}
      </summary>
      <div className="ps-bar">
        <label className="ps-pick"><span className="fg-label">Set</span>
          <select value={sel ?? ''} onChange={(e) => setSel(e.target.value || null)} disabled={!doc.sets.length}>
            {!doc.sets.length ? <option value="">No sets yet</option> : null}
            {doc.sets.map((s) => <option key={s.id} value={s.id}>{s.name}{s.id === doc.active ? ' (active)' : ''}</option>)}
          </select>
        </label>
        {set ? (set.id === doc.active
          ? <button type="button" className="fg-btn sm" disabled={busy} onClick={() => void save({ ...doc, active: null })}>Deactivate</button>
          : <button type="button" className="fg-btn sm primary" disabled={busy} onClick={() => void save({ ...doc, active: set.id })}>Make active</button>) : null}
        {set ? <button type="button" className="fg-btn sm ghost" disabled={busy} onClick={() => { void save({ ...doc, active: doc.active === set.id ? null : doc.active, sets: doc.sets.filter((s) => s.id !== set.id) }); setSel(null); }}>Delete set</button> : null}
        <form className="ps-new" onSubmit={(e) => { e.preventDefault(); create(); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New set name" maxLength={60} aria-label="New set name" />
          <button type="submit" className="fg-btn sm" disabled={busy || !name.trim()}>New set</button>
        </form>
        {busy ? <span className="fg-label">saving…</span> : null}
      </div>
      {msg ? <p className="ps-msg" role="status">{msg}</p> : null}
      {set ? (
        <div className="ps-body">
          <div className="ps-fields">
            <span className="fg-label">Field groups</span>
            {FIELD_GROUPS.map((g) => <Toggle key={g} label={FIELD_LABEL[g]} on={!set.hide.fields.includes(g)} onChange={(v) => edit((s) => ({ ...s, hide: { ...s.hide, fields: tog(s.hide.fields, g, !v) } }))} />)}
            <span className="fg-label">Workstation windows</span>
            {WINDOWS.map((w) => <Toggle key={w} label={WINDOW_LABEL[w]} on={!set.hide.windows.includes(w)} onChange={(v) => edit((s) => ({ ...s, hide: { ...s.hide, windows: tog(s.hide.windows, w, !v) } }))} />)}
            <span className="fg-label">Internal (hidden unless you turn it on)</span>
            {INTERNAL.map((c) => <Toggle key={c} warn label={INTERNAL_LABEL[c]} on={set.internal.includes(c)} onChange={(v) => edit((s) => ({ ...s, internal: tog(s.internal, c, v) }))} />)}
            <span className="ps-note">Journal shows only for productions under their real name. Sovi notes are free text across every production, so they show only while nothing is hidden or aliased. No margin record exists. Secrets are never in a presentation.</span>
          </div>
          <ul className="ps-prods">
            {prods.map((p) => {
              const hidden = set.hide.productions.includes(p.slug);
              const ha = set.hide.assets[p.slug] ?? [];
              const aliased = set.alias.includes(p.slug);
              const sameClient = aliased ? prods.filter((o) => o.slug !== p.slug && o.client === p.client && shownByName(o)).map((o) => o.title) : [];
              return (
                <li key={p.slug} className={hidden ? '' : 'on'} style={{ ['--c' as string]: p.accent ?? 'var(--accent)' }}>
                  <div className="ps-prod">
                    <Toggle label={p.title} on={!hidden} onChange={(v) => edit((s) => ({ ...s, hide: { ...s.hide, productions: tog(s.hide.productions, p.slug, !v) } }))} />
                    {p.alias ? <Toggle label={`Alias name · ${p.alias}`} words={['On', 'Off']} on={aliased} onChange={(v) => edit((s) => ({ ...s, alias: tog(s.alias, p.slug, v) }))} /> : <span className="ps-note">Genovus original</span>}
                    {sameClient.length ? <span className="ps-note ps-warnnote">same client as {sameClient.join(', ')} (shown by name)</span> : null}
                  </div>
                  {!hidden ? (
                    <div className="ps-assets">
                      {p.assets.map((a) => {
                        const surprise = p.surprise.includes(a);
                        return <Toggle key={a} warn={surprise} label={`${ASSET_LABEL[a] ?? a}${surprise ? ' · surprise' : ''}`} on={!ha.includes(a)}
                          onChange={(v) => edit((s) => { const assets = { ...s.hide.assets }; const next = tog(assets[p.slug] ?? [], a, !v); if (next.length) assets[p.slug] = next; else delete assets[p.slug]; return { ...s, hide: { ...s.hide, assets } }; })} />;
                      })}
                    </div>
                  ) : null}
                </li>
              );
            })}
            {!prods.length ? <li className="ps-note">No production is in the presentation projection yet.</li> : null}
          </ul>
          <p className="ps-note">Hidden items are removed on the server before the shared screen loads. While presenting: Shift+P opens this panel, the eye on any card, asset or window hides it, and Helix takes “hide the magazine” by voice or typed.</p>
        </div>
      ) : <p className="fg-pad ps-note">Create a set to save choices for a meeting. Without one, the presentation shows everything except internal details.</p>}
    </details>
  );
}
