// Server deps for the staff-only Director bench (lib/writers-bench.ts). Private Blob only; nothing here logs script text.
import 'server-only';
import { readJson, writeJson } from '@/lib/writers-accounts-deps';
import { directClaude } from '@/lib/writers-direct-claude';
import { BENCH_LEDGER_KEY, benchResultKey, emptyLedger, type BenchDeps, type BenchResult, type Ledger } from '@/lib/writers-bench';

async function updateLedger(f: (l: Ledger) => Ledger): Promise<Ledger> {
  for (let i = 0; i < 8; i++) {                       // compare-and-set: a concurrent writer forces a re-read and re-apply
    const cur = await readJson(BENCH_LEDGER_KEY);
    const l = (cur?.json as Ledger | undefined) ?? emptyLedger();
    const next = f(l);
    if (next === l) return l;                         // nothing to write (refused or no-op)
    if ((await writeJson(BENCH_LEDGER_KEY, next, cur?.etag ?? null)) === 'ok') return next;
  }
  throw new Error('bench ledger busy');
}

export const benchDeps: BenchDeps = {
  token: process.env.WRITERS_BENCH_TOKEN?.trim(),
  now: () => new Date().toISOString(),
  direct: (x, opts) => directClaude(x, opts),
  updateLedger,
  getResult: async (runId) => ((await readJson(benchResultKey(runId)))?.json as BenchResult | undefined) ?? null,
  putResult: async (r) => { await writeJson(benchResultKey(r.runId), r, null); },
};
