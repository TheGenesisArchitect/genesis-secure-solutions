'use client';
// Presentation set (staff only): the operator decides, per presentation, what a shared screen may show. Named sets are
// saved per operator in private storage (/api/console/present-sets); one set is active. A new set starts with
// everything hidden. Per production: Show/Hide, then Show/Hide per asset (trailer, magazine, soundtrack, ...); per set:
// Show/Hide per sensitive field group (version counts, next gate text, department/handoff stats, milestones).
// The server applies the active set to the presentation payload, so hidden things never reach the shared screen.
// A set can hide anything but cannot reveal a real name the operator has not approved: those productions are listed
// with the alias they wear on screen.
import { useCallback, useEffect, useState } from 'react';
import { ASSET_LABEL, FIELD_GROUPS, FIELD_LABEL, newSet, type FieldGroup, type PresentSet, type PresentSetsDoc } from '@/lib/present-sets';

type Prod = { slug: string; present_slug: string; title: string; accent: string | null; alias: string | null; approved: boolean; assets: string[]; surprise: string[] };
const API = '/api/console/present-sets';
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'set';

function Toggle({ on, label, onChange, warn }: { on: boolean; label: string; onChange: (v: boolean) => void; warn?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`ps-tog ${on ? 'on' : ''} ${warn ? 'warn' : ''}`} onClick={() => onChange(!on)}>
      <i aria-hidden /><span>{label}</span><em>{on ? 'Show' : 'Hide'}</em>
    </button>
  );
}

export function PresentationSets() {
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
      if (r.status === 409 && j.doc) { setDoc(j.doc); setMsg('Changed in another tab: reloaded the saved sets.'); return; }
      if (!r.ok || !j.doc) throw new Error(j.error ?? `HTTP ${r.status}`);
      setDoc(j.doc); setMsg(null);
    } catch (e) { setMsg(`Not saved: ${(e as Error).message}. The shared screen still shows the last saved set.`); void load(); }
    finally { setBusy(false); }
  };
  const edit = (fn: (s: PresentSet) => PresentSet) => {
    if (!doc || !sel) return;
    void save({ ...doc, sets: doc.sets.map((s) => (s.id === sel ? { ...fn(s), updated_at: new Date().toISOString() } : s)) });
  };

  if (!doc) return <details className="ps" open><summary><span className="fg-label">Presentation set</span></summary><p className="fg-pad">{msg ?? 'Loading…'}</p></details>;
  const set = doc.sets.find((s) => s.id === sel) ?? null;
  const active = doc.sets.find((s) => s.id === doc.active) ?? null;

  const create = () => {
    const n = name.trim(); if (!n) return;
    let id = slugify(n); while (doc.sets.some((s) => s.id === id)) id = `${slugify(n).slice(0, 26)}-${Math.random().toString(36).slice(2, 5)}`;
    setName(''); setSel(id);
    void save({ ...doc, sets: [...doc.sets, newSet(id, n)] });
  };

  return (
    <details className="ps" open>
      <summary>
        <span className="fg-label">Presentation set</span>
        <span className="ps-active">{active ? <>Active on the shared screen: <b>{active.name}</b></> : <>No active set · presentation shows no production</>}</span>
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
            <span className="fg-label">Field groups (whole set)</span>
            {FIELD_GROUPS.map((g: FieldGroup) => (
              <Toggle key={g} label={FIELD_LABEL[g]} on={set.fields.includes(g)} onChange={(v) => edit((s) => ({ ...s, fields: v ? [...s.fields, g] : s.fields.filter((x) => x !== g) }))} />
            ))}
          </div>
          <ul className="ps-prods">
            {prods.map((p) => {
              const sp = set.productions[p.slug];
              return (
                <li key={p.slug} className={sp ? 'on' : ''} style={{ ['--c' as string]: p.accent ?? 'var(--accent)' }}>
                  <div className="ps-prod">
                    <Toggle label={p.title} on={!!sp} onChange={(v) => edit((s) => { const productions = { ...s.productions }; if (v) productions[p.slug] = { assets: [] }; else delete productions[p.slug]; return { ...s, productions }; })} />
                    <span className="ps-note">{p.alias ? `shown as ${p.alias} until approved` : p.approved ? 'real name and key art approved' : 'Genovus original'}</span>
                  </div>
                  {sp ? (
                    <div className="ps-assets">
                      {p.assets.map((a) => {
                        const surprise = p.surprise.includes(a);
                        return <Toggle key={a} warn={surprise} label={`${ASSET_LABEL[a] ?? a}${surprise ? ' · surprise' : ''}`} on={sp.assets.includes(a)}
                          onChange={(v) => edit((s) => ({ ...s, productions: { ...s.productions, [p.slug]: { assets: v ? [...sp.assets, a] : sp.assets.filter((x) => x !== a) } } }))} />;
                      })}
                    </div>
                  ) : null}
                </li>
              );
            })}
            {!prods.length ? <li className="ps-note">No production is in the presentation projection yet.</li> : null}
          </ul>
          <p className="ps-note">Hidden items are removed on the server before the shared screen loads; nothing hidden is sent. A new set starts with everything hidden.</p>
        </div>
      ) : <p className="fg-pad ps-note">Create a set to choose what a presentation shows.</p>}
    </details>
  );
}
