// Genovus Studio: the series, its episodes and the posting schedule, plus what each platform link brought in
// (Helix tours and inquiries by platform). Everything outward is approved here before it is published by hand.
import Link from 'next/link';
import { ConsoleShell } from '@/components/ConsoleShell';
import { ActionForm } from '@/components/ActionForm';
import { CopyButton } from '@/components/CopyButton';
import { Panel, Chip, Tile, Empty, money } from '@/components/ui';
import { requireStaff } from '@/lib/session';
import { db } from '@/lib/supabase/server';
import { resetDemoFollowUps, studioSetBudget, studioSetVeoLimits, studioSaveSource } from '@/lib/actions';
import { SourceCard, type Source } from '@/components/studio/SourceCard';
import { IMAGE_CENTS, generationConfigured, veoRoom, HERO_VIDEO_MODEL } from '@/lib/studio-gen';
import { StudioHome, type HomeEpisode } from '@/components/studio/StudioHome';
import { V2_EPISODES } from '@/lib/studio-board';
import { motionWorkspaces, progressOf, STATUS_LABEL } from '@/lib/motion-projects';
import { NewProjectForm } from '@/components/motion/NewProjectForm';
import { runwayConfigured, runwayOrganization, CREDIT_CENTS } from '@/lib/runway';
import { metricoolBrands, metricoolConfigured, metricoolLive, GENOVUS_BLOG_ID } from '@/lib/metricool';

export const metadata = { title: 'Studio' };
export const dynamic = 'force-dynamic';

type Character = { name: string; role: string; look: string; sheet: string };
type Bible = { premise?: string; tone?: string; characters?: Character[]; rules?: string[]; tagline?: string; look?: string };
const PLATFORM: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube Shorts' };
const SRC: Record<string, string> = { fb: 'Facebook', ig: 'Instagram', tiktok: 'TikTok', yt: 'YouTube' };
const STAGE: Record<string, string> = { writing: 'pending', shooting: 'info', editing: 'info', review: 'pending', approved: 'done', live: 'done' };
const KIND: Record<string, string> = { teaser: 'Teaser', episode: 'Episode', proof: 'Proof' };
const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : 'Not scheduled');

export default async function Studio() {
  const viewer = await requireStaff();
  const supabase = await db();
  const [{ data: series }, { data: eps }, { data: shots }, { data: posts }, { data: tours }, { data: inq }] = await Promise.all([
    supabase.from('studio_series').select('*').order('created_at').limit(1).maybeSingle(),
    supabase.from('studio_episodes').select('id, code, kind, title, runtime_s, logline, status, sort, final_blob').order('sort'),
    supabase.from('studio_shots').select('episode_id, status'),
    supabase.from('studio_posts').select('id, episode_id, platform, scheduled_for, status, posted_url, mc_status, mc_error').order('scheduled_for'),
    supabase.from('helix_tour_sessions').select('src, seconds').eq('campaign', 'gjk-soft-launch'),
    supabase.from('inquiries').select('source, campaigns!inner(slug)').eq('campaigns.slug', 'gjk-soft-launch'),
  ]);
  const [{ data: refRows }, { data: budget }, { data: spent }] = await Promise.all([
    supabase.from('studio_refs').select('id, character, character_id, slot, approved, status, canonical, error, created_at').order('created_at', { ascending: false }),
    supabase.from('studio_budget').select('monthly_cap_cents, approval_over_cents').maybeSingle(),
    supabase.rpc('studio_spent_cents'),
  ]);
  const [{ data: covers }, { data: takes }] = await Promise.all([
    supabase.from('studio_art').select('id, episode_id').eq('chosen', true).eq('status', 'ready'),
    supabase.from('studio_takes').select('id, kind, studio_shots!inner(n, studio_episodes!inner(code, title))').eq('status', 'ready').order('created_at', { ascending: false }).limit(12),
  ]);
  const { data: sourceRows } = await supabase.from('studio_sources').select('*, studio_episodes(code, title)').order('created_at', { ascending: false });
  const sources = (sourceRows ?? []) as unknown as Source[];
  const coverFor = new Map((covers ?? []).map((c) => [c.episode_id, c.id]));
  const { data: cast } = await supabase.from('studio_characters').select('id, code, name, archetype').eq('status', 'active').order('sort');
  const cap = budget?.monthly_cap_cents ?? 15000;
  const veo = generationConfigured() ? await veoRoom() : null;
  const veoStd = generationConfigured() ? await veoRoom(HERO_VIDEO_MODEL()) : null;
  const used = Number(spent ?? 0);
  // Runway, the StudioNext engine hub: connected, and how many credits are left (a free call).
  // Distribution: the Metricool brand Publish sends to, its connected networks, and drafts vs live.
  const mcBrands = metricoolConfigured() ? await metricoolBrands() : null;
  const mcBrand = mcBrands?.ok ? mcBrands.data.find((b) => b.id === GENOVUS_BLOG_ID()) ?? null : null;
  const runway = runwayConfigured() ? await runwayOrganization().then((o) => ({ ok: true as const, credits: o.creditBalance }), (e: Error) => ({ ok: false as const, error: e.message })) : null;
  const bible = (series?.bible ?? {}) as Bible;
  const motion = await motionWorkspaces();
  const epTitle = new Map((eps ?? []).map((e) => [e.id, e]));
  const posted = (posts ?? []).filter((p) => p.status === 'posted').length;
  const tourBy = (s: string) => (tours ?? []).filter((t) => t.src === s).length;
  const inqBy = (s: string) => (inq ?? []).filter((i) => i.source === s).length;
  return (
    <ConsoleShell title="Studio" crumbs={[{ href: '/console', label: 'Enterprise' }, { label: 'Studio' }]}>
      <Link href="/console/studio/unedit/newsroom" className="ue-entry">
        <span className="ue-entry-dot" aria-hidden="true" />
        <span><b>UnEdit Studio</b><span className="muted">Newsroom, record, edit and publish in one place: Helix researches the story, you record it, and the episode, clips and posts come back on one Approve.</span></span>
        <span className="btn small primary">Open</span>
      </Link>
      <Panel title="Genovus Motion projects" sub="Client productions and originals, from brief to delivery · shared with the Data Center"
        actions={<Link className="btn small" href="/console/datacenter">Open in the Data Center</Link>}>
        <div className="grid" style={{ gap: 8 }}>
          {motion.reg.map((p) => { const pr = progressOf(p); return (
            <Link key={p.slug} href={`/console/studio/projects/${p.slug}`} className="row mp-row" style={{ gap: 10, alignItems: 'center' }}>
              <b>{p.title}</b>
              <Chip kind={p.status === 'delivered' ? 'done' : 'info'}>{STATUS_LABEL[p.status]} · {pr.current}</Chip>
              <span className="mp-bar" style={{ width: 120 }}><i style={{ width: `${Math.round(pr.pct * 100)}%` }} /></span>
              <span className="soft">{pr.done}/{pr.total} stages{p.client ? ` · ${p.client}` : ''}</span>
            </Link>
          ); })}
          {motion.legacy.map((c) => (
            <Link key={c.slug} href={`/console/studio/projects/${c.slug}`} className="row" style={{ gap: 10, alignItems: 'center' }}>
              <b>{c.title}</b>
              <Chip kind="info">{c.stages.find((s) => s.status === 'in_progress')?.label ?? 'Delivered'}</Chip>
              <span className="soft">{c.client}</span>
            </Link>
          ))}
          {!motion.reg.length && !motion.legacy.length ? <span className="soft">No launched projects yet.</span> : null}
        </div>
        <details className="mp-new">
          <summary className="btn primary small">+ New project</summary>
          <NewProjectForm from="motion" />
        </details>
      </Panel>
      {series ? (
        <>
          <StudioHome episodes={(eps ?? []) as HomeEpisode[]} covers={coverFor} featured="gjk-h01" current={V2_EPISODES} progress={new Map((eps ?? []).map((e) => { const s = (shots ?? []).filter((x) => x.episode_id === e.id); return [e.id, { done: s.filter((x) => x.status === 'approved' || x.status === 'take_ok').length, total: s.length }]; }))} />
          <div className="grid g4">
            <Tile label="Episodes" value={<span className="num">{eps?.length ?? 0}</span>} hint={`${(eps ?? []).filter((e) => e.status === 'approved' || e.status === 'live').length} approved`} />
            <Tile label="Studio budget" value={<span className="num">{money(used)}</span>} hint={`of ${money(cap)} this month · ${Math.max(0, Math.round(100 - (100 * used) / Math.max(1, cap)))}% left`} />
            <Tile label="Posts live" value={<span className="num">{posted}/{posts?.length ?? 0}</span>} hint="Facebook, Instagram, TikTok, YouTube" />
            <Tile label="Helix tours from the campaign" value={<span className="num">{tours?.length ?? 0}</span>} hint={`${inq?.length ?? 0} inquiries credited`} />
          </div>
          <div className="grid g4">
            <Tile label="Distribution · Metricool" value={!mcBrands ? 'Not connected' : !mcBrands.ok ? 'Key refused' : mcBrand ? (metricoolLive() ? 'Live' : 'Drafts') : 'Brand missing'} hint={!mcBrands ? 'Add METRICOOL_GENOVUS_API_KEY in Vercel' : !mcBrands.ok ? mcBrands.error : mcBrand ? `${mcBrand.label}: ${mcBrand.networks.join(', ') || 'no networks connected'}. Publish sends Instagram and Facebook posts${metricoolLive() ? ' to go out at their time' : ' as drafts to check in Metricool (METRICOOL_MODE=publish to go live)'}.` : `Brand ${GENOVUS_BLOG_ID()} isn't on this Metricool account`} />
            <Tile label="Runway engine" value={!runway ? 'Not connected' : runway.ok ? <span className="num">{runway.credits.toLocaleString('en-US')}</span> : 'Key refused'} hint={!runway ? 'Add Genovus_Runway_API_Key in Vercel' : runway.ok ? `credits left · about ${money(runway.credits * CREDIT_CENTS)} · Seedance 2.5, Gen-4.5, Act-Two, ElevenLabs v4` : runway.error} />
          </div>

          <details className="sx-all"><summary>Every episode, with posting status</summary>
          <section className="gallery" aria-label="Season 1 gallery">
            {(eps ?? []).map((e) => {
              const s = (shots ?? []).filter((x) => x.episode_id === e.id);
              const p = (posts ?? []).filter((x) => x.episode_id === e.id);
              const cover = coverFor.get(e.id);
              return (
                <Link key={e.id} href={`/console/studio/${e.code}`} className="gv-poster">
                  {cover ? <img src={`/api/studio/thumb/${cover}`} alt={`${e.title} cover`} loading="lazy" /> : (
                    <span className="gv-poster-blank"><img src="/brand/genovus/genovus-egg.svg" alt="" /><b>{e.title}</b><small>Generate a thumbnail →</small></span>
                  )}
                  <span className="gv-poster-meta">
                    <span className="row" style={{ gap: 6 }}><Chip kind="info">{KIND[e.kind]}</Chip><Chip kind={STAGE[e.status]}>{e.status}</Chip></span>
                    <b>{e.title}</b>
                    <small>{e.runtime_s}s · shots {s.filter((x) => x.status === 'approved' || x.status === 'take_ok').length}/{s.length} · posts {p.filter((x) => x.status === 'posted').length}/{p.length}</small>
                  </span>
                </Link>
              );
            })}
          </section>
          </details>
          <Panel title="Trend board · Trend Remix" sub="Viral moments we build on, three legitimate ways: the platform's own Stitch/Remix (their first seconds, credited, posted in-app), a written license from the creator, or an original in the same energy. Rights are checked before an episode can be approved.">
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,320px),1fr))', alignItems: 'start' }}>
              {sources.map((s) => <SourceCard key={s.id} s={s} />)}
            </div>
            <details>
              <summary style={{ cursor: 'pointer', fontWeight: 700 }}>+ Add a viral moment</summary>
              <ActionForm action={studioSaveSource} className="form" resetOnOk style={{ marginTop: 10 }}>
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <label className="field" style={{ flex: '2 1 280px' }}><span>Link to the post</span><input className="input" name="url" type="url" required placeholder="https://www.instagram.com/reel/…" /></label>
                  <label className="field" style={{ flex: '1 1 160px' }}><span>Platform</span><select className="select" name="platform" defaultValue="instagram"><option value="instagram">Instagram</option><option value="tiktok">TikTok</option><option value="facebook">Facebook</option><option value="youtube">YouTube</option><option value="other">Other</option></select></label>
                  <label className="field" style={{ flex: '1 1 160px' }}><span>Creator</span><input className="input" name="creator" placeholder="@handle" /></label>
                </div>
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <label className="field" style={{ flex: '2 1 240px' }}><span>What happens in it</span><input className="input" name="title" required maxLength={120} placeholder="e.g. Dancer brings the house down" /></label>
                  <label className="field" style={{ flex: '1 1 200px' }}><span>Route</span><select className="select" name="route" defaultValue="stitch"><option value="stitch">Stitch / Remix (in-app)</option><option value="licensed">License the clip</option><option value="inspired">Inspired original</option></select></label>
                  <label className="field" style={{ flex: '1 1 200px' }}><span>For episode</span><select className="select" name="episode" defaultValue=""><option value="">Idea only (no episode yet)</option>{(eps ?? []).map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select></label>
                </div>
                <label className="field"><span>Our angle</span><input className="input" name="notes" maxLength={1000} placeholder="Where we cut in, and the Genovus message" /></label>
                <button className="btn primary small" type="submit" style={{ justifySelf: 'start' }}>Add to the board</button>
              </ActionForm>
            </details>
          </Panel>

          {(() => { const fresh = (takes ?? []).filter((tk) => V2_EPISODES.has((tk.studio_shots as unknown as { studio_episodes: { code: string } }).studio_episodes.code)); return (
            <Panel title="Fresh takes" sub="The latest shots from the current cast">
              {fresh.length ? <div className="take-strip">
                {fresh.map((tk) => {
                  const sh = tk.studio_shots as unknown as { n: number; studio_episodes: { code: string; title: string } };
                  return (
                    <Link key={tk.id} href={`/console/studio/${sh.studio_episodes.code}`} className="take gv-take">
                      <video src={`/api/studio/media/take/${tk.id}#t=0.5`} muted playsInline preload="metadata" />
                      <span className="muted" style={{ fontSize: 12 }}>{sh.studio_episodes.title} · shot {sh.n}</span>
                    </Link>
                  );
                })}
              </div> : <p className="muted" style={{ margin: 0 }}>No takes yet from Marcus, Tasha and Julian. The trailer’s takes land here as Runway delivers them; earlier takes with the retired cast stay in the archive.</p>}
            </Panel>
          ); })()}

          <Panel title="Cast · Marcus, Tasha and Julian" sub="The GENOVUS team from the Cast Character Bible V2 (Oct 12, 2026). Each face is locked to the V2 reference sheet before it goes into a shot." actions={<span className="row" style={{ gap: 6 }}><Link className="btn small" href="/console/studio/cast">Cast &amp; identity</Link><Link className="btn small ghost" href="/console/studio/bible">Character Bible</Link></span>}>
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,300px),1fr))', alignItems: 'start' }}>
              {(cast ?? []).map((c) => {
                const fr = (refRows ?? []).find((r) => (r as { character_id?: string; slot?: string; approved?: boolean }).character_id === c.id && (r as { slot?: string }).slot === 'FACE_FRONT' && (r as { approved?: boolean }).approved);
                const sheet = { MARCUS01: 'marcus', TASHA01: 'tasha', JULIAN01: 'julian' }[c.code as string];
                return (
                  <Link key={c.id} href={`/console/studio/cast/${c.code}`} className="tile cast-card">
                    {fr ? <img src={`/api/studio/media/ref/${fr.id}`} alt={`${c.name}`} /> : sheet ? <img src={`/studio/cast/${sheet}.jpg`} alt={`${c.name}`} /> : <span className="cast-blank">{c.name[0]}</span>}
                    <span className="grid" style={{ gap: 4 }}><b style={{ font: '800 16px var(--display)' }}>{c.name}</b><span className="muted" style={{ fontSize: 13 }}>{c.archetype}</span><span className="soft" style={{ fontSize: 12 }}>{fr ? 'Face locked' : sheet ? 'Locked to the V2 reference sheet' : 'Generate and approve the front portrait'}</span></span>
                  </Link>
                );
              })}
            </div>
            {viewer.staff.role === 'admin' ? (
              <ActionForm action={studioSetBudget} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
                <label className="field" style={{ width: 160 }}><span>Monthly cap (USD)</span><input className="input" name="cap" defaultValue={(cap / 100).toFixed(0)} inputMode="decimal" /></label>
                <label className="field" style={{ width: 220 }}><span>Admin needed above (USD)</span><input className="input" name="approval" defaultValue={((budget?.approval_over_cents ?? 500) / 100).toFixed(2)} inputMode="decimal" /></label>
                <button className="btn small" type="submit">Save budget</button>
              </ActionForm>
            ) : null}
            {veo ? (
              <div className="grid" style={{ gap: 8 }}>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  <b>Veo rate limits</b> (reset at midnight Pacific): Fast {veo.usedToday} of {veo.limits.perDay} today, up to {veo.limits.perMinute} a minute{veo.waiting ? <>, <b>{veo.waiting}</b> scheduled</> : null}{veoStd ? <> · Standard (hero) {veoStd.usedToday} of {veoStd.limits.perDay} today, up to {veoStd.limits.perMinute} a minute{veoStd.waiting ? <>, <b>{veoStd.waiting}</b> scheduled</> : null}</> : null}. Takes past a limit wait in line; none are refused.
                </p>
                {viewer.staff.role === 'admin' ? (
                  <ActionForm action={studioSetVeoLimits} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
                    <label className="field" style={{ width: 160 }}><span>Fast per minute</span><input className="input" name="rpm" defaultValue={veo.limits.perMinute} inputMode="numeric" /></label>
                    <label className="field" style={{ width: 160 }}><span>Fast per day</span><input className="input" name="rpd" defaultValue={veo.limits.perDay} inputMode="numeric" /></label>
                    <label className="field" style={{ width: 180 }}><span>Standard per minute</span><input className="input" name="std_rpm" defaultValue={veoStd?.limits.perMinute ?? 2} inputMode="numeric" /></label>
                    <label className="field" style={{ width: 180 }}><span>Standard per day</span><input className="input" name="std_rpd" defaultValue={veoStd?.limits.perDay ?? 10} inputMode="numeric" /></label>
                    <button className="btn small" type="submit">Save limits</button>
                    <a className="btn small ghost" href="https://aistudio.google.com/rate-limit" target="_blank" rel="noreferrer">See your limits in AI Studio ↗</a>
                  </ActionForm>
                ) : null}
              </div>
            ) : null}
          </Panel>


          <div className="grid g2" style={{ alignItems: 'start' }}>
            <Panel title="Posting schedule" sub="Eastern time · organic only · each post approved before it goes out">
              <div className="table-wrap">
                <table className="t">
                  <thead><tr><th>When</th><th>Episode</th><th>Platform</th><th>Status</th></tr></thead>
                  <tbody>
                    {(posts ?? []).map((p) => (
                      <tr key={p.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>{when(p.scheduled_for)}</td>
                        <td><Link href={`/console/studio/${epTitle.get(p.episode_id)?.code}`}>{epTitle.get(p.episode_id)?.title}</Link></td>
                        <td>{PLATFORM[p.platform]}</td>
                        <td>{p.posted_url ? <a href={p.posted_url} target="_blank" rel="noreferrer"><Chip kind="done">live ↗</Chip></a> : <Chip kind={p.status === 'approved' ? 'info' : 'pending'}>{p.status}</Chip>}{p.mc_status && !p.posted_url ? <small className={p.mc_status === 'ERROR' || p.mc_status === 'SKIPPED' ? 'pc-warn' : 'muted'} style={{ display: 'block', fontSize: 11 }} title={p.mc_error ?? undefined}>Metricool: {p.mc_status === 'DRAFT' ? 'draft' : p.mc_status === 'SCHEDULED' || p.mc_status === 'PENDING' ? 'scheduled' : p.mc_status === 'SKIPPED' || p.mc_status === 'ERROR' ? 'not sent' : p.mc_status.toLowerCase()}</small> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            <div className="grid" style={{ alignContent: 'start' }}>
              <Panel title="What each platform brings" sub="From the tracked links: Helix tours started and inquiries sent">
                <dl className="kv lines">
                  {Object.entries(SRC).flatMap(([k, l]) => [<dt key={`${k}-t`}>{l}</dt>, <dd key={`${k}-d`}>{tourBy(k)} tours · {inqBy(k)} inquiries</dd>])}
                </dl>
              </Panel>
              <Panel title="Filming kit" sub="The phone moment is the real app with a demo agency, never real customers">
                <p className="soft" style={{ margin: 0, fontSize: 14 }}>Reset the demo agency’s follow-ups so “Tomorrow · your list is ready” shows The Hendersons at 9:30, then open the page on a phone and screen-record.</p>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <ActionForm action={resetDemoFollowUps}><button className="btn small primary" type="submit">Reset demo follow-ups</button></ActionForm>
                  <Link className="btn small" href="/app/demo-brooks/follow-ups?film=1">Open the filming page →</Link>
                  <CopyButton text="https://genovus.io/app/demo-brooks/follow-ups?film=1" label="Copy link for your phone" />
                </div>
              </Panel>
            </div>
          </div>

          <Panel title="Series bible" sub={bible.tone}>
            {bible.premise ? <p style={{ margin: 0 }}>{bible.premise}</p> : null}
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,280px),1fr))' }}>
              {(bible.characters ?? []).map((ch) => (
                <div key={ch.name} className="tile" style={{ gap: 8 }}>
                  {(ch as Character & { portrait?: string }).portrait ? <img src={(ch as Character & { portrait?: string }).portrait} alt={ch.name} style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 12 }} /> : null}
                  <span className="spread"><b style={{ font: '800 16px var(--display)' }}>{ch.name}</b><span className="muted" style={{ fontSize: 12 }}>{ch.role}</span></span>
                  <span className="soft" style={{ fontSize: 13 }}>{ch.look}</span>
                  <span className="row" style={{ gap: 6 }}><CopyButton text={ch.sheet} label="Copy identity brief" /><span className="muted" style={{ fontSize: 11 }}>Attach the V2 reference sheet</span></span>
                </div>
              ))}
            </div>
            {bible.look ? <p className="muted" style={{ margin: 0, fontSize: 13 }}><b>Look:</b> {bible.look}</p> : null}
            <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 14 }}>{(bible.rules ?? []).map((r) => <li key={r}>{r}</li>)}</ul>
          </Panel>
        </>
      ) : <Panel><Empty title="No series yet">Load Season 1 with scripts/seed-studio.mjs.</Empty></Panel>}
    </ConsoleShell>
  );
}
