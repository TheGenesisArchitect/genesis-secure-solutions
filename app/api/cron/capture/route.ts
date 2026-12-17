// Daily: rebuild the Capture room's USAspending re-compete feed and the SAM.gov feed (open bids + our own registration
// watch), scored for GSS fit and stored privately in Blob. Read-only against both; nothing is bid or submitted. The only
// email is to the operator, once, on the day GSS's SAM.gov registration first shows as active (with the UEI).
import { cronAuthorized } from '@/lib/cron';
import { buildUsaspendingFeed } from '@/lib/capture-feed';
import { saveFeed, saveSam } from '@/lib/capture';
import { fetchGssSam, runSam, samKey, saveSamState, type EntityStatus } from '@/lib/capture-sam';
import { sendEmail } from '@/lib/email';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new Response('Unauthorized', { status: 401 });
  // the two sources are independent: one failing never blanks the other
  // SAM.gov: the GSS site owns the key and the daily pull (and emails the operator); without a key of its own the console
  // only reads those stored results. Never give both projects the key: they would share one ~10-a-day personal limit.
  const own = !!samKey();
  const [u, run, gss] = await Promise.allSettled([buildUsaspendingFeed(), own ? runSam() : Promise.resolve(null), own ? Promise.resolve(null) : fetchGssSam()]);
  const s = run.status === 'fulfilled' && run.value ? { status: 'fulfilled' as const, value: run.value.feed }
    : gss.status === 'fulfilled' && gss.value ? { status: 'fulfilled' as const, value: gss.value }
    : run.status === 'rejected' ? run : gss.status === 'rejected' ? gss : { status: 'rejected' as const, reason: 'no SAM.gov key and no GSS feed token' };
  if (run.status === 'fulfilled' && run.value) {
    const st = run.value.state;
    if (st.entity?.state === 'active' && !st.entity.notifiedAt) {
      const r = await registeredEmail(st.entity);
      if (r.ok) st.entity.notifiedAt = new Date().toISOString();
      console.log(`[capture] SAM.gov registration active, operator email ${r.ok ? 'sent' : `failed: ${r.error}`}`);
    }
    await saveSamState(st);
  }
  if (u.status === 'fulfilled') { await saveFeed(u.value); console.log(`[capture] USAspending: scanned ${u.value.scanned}, in window ${u.value.in_window}, kept ${u.value.kept}`); }
  else console.error(`[capture] USAspending failed: ${u.reason instanceof Error ? u.reason.message : u.reason}`);
  if (s.status === 'fulfilled') { await saveSam(s.value); console.log(`[capture] SAM.gov: ${s.value.state}, scanned ${s.value.scanned}, kept ${s.value.kept}`); }
  else console.error(`[capture] SAM.gov failed: ${s.reason instanceof Error ? s.reason.message : s.reason}`);
  return Response.json({
    usaspending: u.status === 'fulfilled' ? { scanned: u.value.scanned, in_window: u.value.in_window, kept: u.value.kept } : { error: String(u.reason) },
    sam: s.status === 'fulfilled' ? { state: s.value.state, scanned: s.value.scanned, kept: s.value.kept } : { error: String(s.reason) },
  }, { status: u.status === 'fulfilled' ? 200 : 502 });
}

/** One plain email to the operator's own inbox: the registration is active and the UEI is issued. */
function registeredEmail(e: EntityStatus) {
  const to = process.env.CAPTURE_BRIEF_TO || 'anthony@genovus.io';
  const rows: [string, string][] = [['UEI', e.uei ?? ''], ['CAGE', e.cage ?? 'not shown yet'], ['Status', e.status ?? 'Active'], ['Renew by', e.expires ?? 'n/a']];
  const next = ['Put the UEI in the ARC vendor form (the box labeled DUNS).', 'Finish any SAM.gov sections still open (you enter the EIN and bank details, and certify Reps & Certs).',
    'Tell Claude: the UEI and CAGE go into the capability statement, gssgov.com and the ARC proposal.'];
  const esc = (x: string) => x.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#121419"><p style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#E8590C;font-weight:700">SAM.gov registration</p>
<h1 style="font-size:22px;margin:0 0 12px">Genesis Secure Solutions is registered.</h1><table style="border-collapse:collapse;font-size:15px">${rows.map(([k, v]) => `<tr><td style="padding:6px 16px 6px 0;color:#555A64">${k}</td><td style="padding:6px 0"><b>${esc(v)}</b></td></tr>`).join('')}</table>
<p style="margin:18px 0 6px;font-weight:700">Next</p><ol style="margin:0;padding-left:20px;line-height:1.6">${next.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
<p style="font-size:12px;color:#8b909a;margin-top:20px">From the daily SAM.gov check in the Capture room. Public SAM.gov data, checked ${esc(e.checked.slice(0, 10))}.</p></div>`;
  const text = ['Genesis Secure Solutions is registered in SAM.gov.', ...rows.map(([k, v]) => `${k}: ${v}`), '', 'Next:', ...next.map((x, i) => `${i + 1}. ${x}`)].join('\n');
  return sendEmail({ to, subject: `SAM.gov: GSS is registered (UEI ${e.uei})`, html, text, from: 'Genovus Capture <hello@genovus.io>' });
}
