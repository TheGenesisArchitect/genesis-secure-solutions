// Tests for the Writer's Room dispatcher's pure decision (lib/writers-dispatch-core.ts): reaping, one voicing job at
// a time, oldest first, no double launch, the price cap and the per-job budget. No network, no Runpod.
//   node scripts/test-writers-dispatch.mts
import { decide, dispatchOn, jobOfPod, minutesFor, podName, policyFromEnv, DEFAULT_POLICY, type JobFact, type MachineFact } from '../lib/writers-dispatch-core.ts';

let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };
const NOW = Date.parse('2026-12-29T22:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60000).toISOString();
const id = (c: string) => c.repeat(16);
const J = (c: string, status: string, ageMin: number, leaseMin: number | null = null): JobFact => ({ jobId: id(c), status, createdAt: ago(ageMin), leaseUntil: leaseMin === null ? null : ago(-leaseMin) });
const M = (c: string, ageMin: number, usdHr = 0.59): MachineFact => ({ id: `pod${c}`, jobId: id(c), createdAt: ago(ageMin), usdHr, status: 'RUNNING' });

check(podName(id('a'), 2) === `wr-${id('a')}-2` && jobOfPod(podName(id('a'), 2)) === id('a') && jobOfPod('genovus-comfy-1') === null && jobOfPod('wr-short-1') === null, 'names: wr-<job>-<n> round-trips; other pods are never ours');
check(minutesFor(0.59, DEFAULT_POLICY) === 180 && minutesFor(2.69, { ...DEFAULT_POLICY, jobBudgetUsd: 3 }) === Math.floor((3 / 2.69) * 60) - 15, 'budget: budget / $hr less 15 min teardown, capped at 180 min');
check(minutesFor(2.69, DEFAULT_POLICY) * 2.69 / 60 <= 10, 'budget: the dearest rung still fits inside $10');

let d = decide([J('a', 'queued', 5)], [], NOW);
check(d.length === 1 && d[0].action === 'launch' && d[0].jobId === id('a'), 'launch: a queued job with nothing running starts a machine');
check(d[0].action === 'launch' && d[0].ladder[0].gpu === 'NVIDIA A40' && d[0].ladder.every((r) => r.usd_hr <= 3), 'launch: cheapest card first, nothing above $3/hr');

d = decide([J('a', 'queued', 5), J('b', 'queued', 30)], [], NOW);
check(d[0].action === 'launch' && d[0].jobId === id('b'), 'order: the oldest queued script goes first');

d = decide([J('a', 'running', 40, 20), J('b', 'queued', 5)], [M('a', 40)], NOW);
check(d.length === 1 && d[0].action === 'wait' && /one voicing job/.test(d[0].reason), 'limit: a second script waits while one is voicing (voice provider: 5 lines per account)');

d = decide([J('a', 'running', 40, 20), J('b', 'queued', 5)], [], NOW);
check(d[0].action === 'wait', 'limit: a job leased by another worker (the desktop fallback) also holds the one slot');

d = decide([J('a', 'queued', 5)], [M('a', 3)], NOW);
check(d.length === 1 && d[0].action === 'wait', 'no double launch: a machine already booting for the job');

d = decide([J('a', 'queued', 5, 10)], [], NOW);
check(d[0].action === 'wait' && d[0].reason === 'queue empty', 'no double launch: a queued job with a live lease is being claimed');

d = decide([J('a', 'review', 60), J('b', 'queued', 5)], [M('a', 60)], NOW);
check(d[0].action === 'reap' && d[0].machine === 'poda' && d[1].action === 'launch' && d[1].jobId === id('b'), 'reap: a landed job frees its machine and the next script starts in the same pass');
d = decide([J('a', 'failed', 60)], [M('a', 60)], NOW);
check(d[0].action === 'reap' && /failed/.test((d[0] as { reason: string }).reason), 'reap: a failed job');
d = decide([], [{ id: 'podx', jobId: null, createdAt: ago(1), usdHr: 0.59, status: 'RUNNING' }], NOW);
check(d[0].action === 'reap', 'reap: a machine with no job');
d = decide([J('a', 'running', 200, 20)], [M('a', 190)], NOW);
check(d[0].action === 'reap' && /budget/.test((d[0] as { reason: string }).reason), 'reap: past its budgeted minutes ($10 cap)');
d = decide([J('a', 'queued', 30)], [M('a', 25)], NOW);
check(d[0].action === 'reap' && /never claimed/.test((d[0] as { reason: string }).reason), 'reap: a machine that never claimed its job in 20 min');

const p = policyFromEnv({ WRITERS_DISPATCH_MAX_USD_HR: '9', WRITERS_DISPATCH_JOB_USD: '50', WRITERS_DISPATCH_MAX: '2' });
check(p.maxUsdHr === 3 && p.jobBudgetUsd === 10 && p.maxConcurrent === 2, 'policy: env can lower but never raise the operator caps ($3/hr, $10/job)');
d = decide([J('a', 'queued', 5)], [], NOW, { ...DEFAULT_POLICY, maxUsdHr: 0.5 });
check(d[0].action === 'wait' && /price cap/.test((d[0] as { reason: string }).reason), 'cap: no rung under the cap = wait, never overspend');
check(!dispatchOn(undefined) && !dispatchOn('off') && dispatchOn('on'), 'switch: dispatch is off unless explicitly on');

console.log(`\n${n} checks, ${ok ? 'all passed' : 'FAILURES'}`);
process.exit(ok ? 0 : 1);
