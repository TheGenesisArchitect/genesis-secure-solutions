// A client announcement on the agency's Home page (client_announcements, lib/email-announcement.ts): the same eyebrow,
// headline, note, stats and list as the email, with its button into the dashboard. The owner closes it once read;
// staff viewing the dashboard can't close it for them. Same look as the lifetime card (LifetimeCongrats).
import Link from 'next/link';
import { ActionForm } from './ActionForm';
import { closeAnnouncement } from '@/lib/announcement-actions';

export type Announcement = {
  id: string; eyebrow: string; headline: string; note: string; stats: { v: string; l: string }[];
  items_title: string | null; items: { label: string; blurb: string }[]; cta_label: string; cta_path: string;
};

export function AnnouncementCard({ a, slug, canClose }: { a: Announcement; slug: string; canClose: boolean }) {
  const base = `/app/${slug}`;
  const paras = a.note.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return (
    <section className="panel lifetime" aria-labelledby={`ann-${a.id}`}>
      <div className="lifetime-glow" aria-hidden />
      <div className="lifetime-head">
        <img src="/brand/genovus/genovus-mark-128.png" width={44} height={44} alt="" />
        <div>
          <div className="lifetime-eyebrow">{a.eyebrow}</div>
          <h2 id={`ann-${a.id}`}>{a.headline}</h2>
        </div>
      </div>
      {paras.map((p, i) => <p key={i} className="lifetime-thanks">{p}</p>)}
      {a.stats.length ? (
        <div className="lifetime-stats">{a.stats.map((s) => <div key={s.l}><b>{s.v}</b><span>{s.l}</span></div>)}</div>
      ) : null}
      {a.items.length ? (
        <div className="lifetime-adds">
          {a.items_title ? <div className="lifetime-sub">{a.items_title}</div> : null}
          <ul>{a.items.map((m) => <li key={m.label}><b>{m.label}</b><span>{m.blurb}</span></li>)}</ul>
        </div>
      ) : null}
      <div className="lifetime-actions">
        <Link className="btn primary" href={`${base}${a.cta_path}`}>{a.cta_label}</Link>
        <Link className="btn" href={`${base}/helix`}>Ask Helix about it</Link>
        {canClose ? (
          <ActionForm action={closeAnnouncement}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={a.id} />
            <button className="btn ghost" type="submit">Close</button>
          </ActionForm>
        ) : null}
      </div>
    </section>
  );
}
