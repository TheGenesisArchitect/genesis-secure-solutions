// Data Center: the cloud machines genovus.io starts by itself (Writer's Room dispatcher). Reads writers_compute_runs and
// writers_dispatch_log (migration 0124): every machine, what it ran, how long, what it cost, and every dispatch
// decision. Capacity is measured here before anything is bought (operator 2026-12-29). Staff only (the page gates it).
import { Panel, Tile, Chip, Empty } from '@/components/ui';
import { adminDb } from '@/lib/supabase/admin';
import { dispatchOn, policyFromEnv } from '@/lib/writers-dispatch-core';

type Run = { job_id: string | null; attempt: number | null; machine: string; hardware: string | null; provider_ref: string | null; usd_hr: number | null; started_at: string | null; ended_at: string | null; seconds: number | null; usd: number | null; outcome: string | null };
type LogRow = { at: string; action: string; reason: string | null; job_id: string | null; queued: number; running: number };

const VOICE_SLOT_SCRIPTS_PER_DAY = 30;   // one voicing job at a time, ~45 min of voicing per feature (measured 12-26)
const money = (n: number) => `$${n.toFixed(2)}`;
const mins = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.round(s / 60)} min`);
const et = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export async function CloudMachines() {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  let runs: Run[] = [], logs: LogRow[] = [], err: string | null = null;
  try {
    const db = adminDb();
    const [r, l] = await Promise.all([
      db.from('writers_compute_runs').select('job_id, attempt, machine, hardware, provider_ref, usd_hr, started_at, ended_at, seconds, usd, outcome').gte('created_at', since).order('created_at', { ascending: false }).limit(200),
      db.from('writers_dispatch_log').select('at, action, reason, job_id, queued, running').order('at', { ascending: false }).limit(25),
    ]);
    if (r.error || l.error) err = (r.error ?? l.error)!.message;
    runs = (r.data ?? []) as Run[]; logs = (l.data ?? []) as LogRow[];
  } catch (e) { err = (e as Error).message; }

  const on = dispatchOn(process.env.WRITERS_DISPATCH);
  const p = policyFromEnv(process.env);
  const missing = ['RUNPOD_API_KEY', 'RUNWAY_API_KEY', 'WRITERS_WORKER_TOKEN'].filter((k) => !process.env[k]);
  const live = runs.filter((r) => !r.ended_at);
  const done = runs.filter((r) => r.ended_at);
  const ok = done.filter((r) => r.outcome === 'ok');
  const spend = done.reduce((a, r) => a + (Number(r.usd) || 0), 0);
  const busyS = done.reduce((a, r) => a + (r.seconds || 0), 0);
  const week = ok.filter((r) => r.ended_at && Date.parse(r.ended_at) > Date.now() - 7 * 86400_000).length;
  const perDay = week / 7;
  const avgS = ok.length ? ok.reduce((a, r) => a + (r.seconds || 0), 0) / ok.length : 0;

  return (
    <>
      <div className="grid g4">
        <Tile label="Dispatcher" value={on ? 'On' : 'Off'} hint={on ? `${p.maxConcurrent} voicing job at a time · cap $${p.maxUsdHr}/hr · $${p.jobBudgetUsd}/job` : missing.length ? `Waiting on: ${missing.join(', ')}` : 'Ready; set WRITERS_DISPATCH=on to start'} />
        <Tile label="Machines live" value={String(live.length)} hint={live.map((r) => r.hardware).filter(Boolean).join(' · ') || 'none billing now'} />
        <Tile label="Cloud spend, 30 days" value={money(spend)} hint={`${done.length} machines · ${mins(busyS)} busy · ${ok.length} rooms landed`} />
        <Tile label="Throughput vs ceiling" value={`${perDay.toFixed(1)} / ${VOICE_SLOT_SCRIPTS_PER_DAY} a day`} hint={`Ceiling = voice provider's 5 lines at once. ${avgS ? `Average script ${mins(avgS)} on a machine.` : 'No landed script yet.'} Upgrade when the 7-day rate passes ~70%.`} />
      </div>
      <Panel title="Cloud machines" sub="Every machine genovus.io started for a script: hardware, time, cost and how it ended. Machines remove themselves when the job exits; the dispatcher cleans up anything left.">
        {err ? <Empty title="Machine records not readable yet">{err.includes('does not exist') ? 'Migration 0124 has not reached this database yet.' : err}</Empty>
          : runs.length ? (
            <div className="table-wrap">
              <table className="t">
                <thead><tr><th>Started (ET)</th><th>Job</th><th>Machine</th><th>Time</th><th>Cost</th><th>Outcome</th></tr></thead>
                <tbody>{runs.map((r, i) => (
                  <tr key={i}>
                    <td>{r.started_at ? et(r.started_at) : '-'}</td>
                    <td><code>{r.job_id?.slice(0, 8) ?? '-'}</code>{r.attempt ? ` · #${r.attempt}` : ''}</td>
                    <td>{r.hardware ?? r.machine}<div className="soft">{r.usd_hr ? `$${Number(r.usd_hr).toFixed(2)}/hr` : ''}</div></td>
                    <td className="num">{r.seconds ? mins(r.seconds) : r.ended_at ? '-' : 'running'}</td>
                    <td className="num">{r.usd != null ? money(Number(r.usd)) : '-'}</td>
                    <td>{r.ended_at ? <Chip kind={r.outcome === 'ok' ? 'done' : r.outcome === 'failed' ? 'blocked' : 'pending'}>{r.outcome ?? 'ended'}</Chip> : <Chip kind="info">live</Chip>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <Empty title="No cloud machines yet">The first one starts when a writer submits a script with the dispatcher on.</Empty>}
      </Panel>
      <Panel title="Dispatch decisions" sub="Why each machine started, waited or was removed (newest first)">
        {logs.length ? (
          <ul className="dc-lessons">{logs.map((l, i) => (
            <li key={i}><b>{l.action}</b> {l.reason} <span className="soft">{et(l.at)}{l.job_id ? ` · ${l.job_id.slice(0, 8)}` : ''} · queue {l.queued}, running {l.running}</span></li>
          ))}</ul>
        ) : <Empty title="No decisions logged yet" />}
      </Panel>
    </>
  );
}
