// Writer's Room record store: the PURE half (no server-only), so scripts/test-writers-store.mts loads it directly.
// Records the platform writes move from private Blob JSON to the writers_records table (migration 0124). The key stays
// the Blob pathname, so every caller, test and worker keeps its key functions; only the I/O underneath changes.
// WRITERS_STORE: blob (default until the cutover) | dual (database first; a record not yet copied is read from Blob and
// copied in; every write is mirrored to Blob so flipping back to blob loses nothing) | db (database only).

export type StoreMode = 'blob' | 'dual' | 'db';

export function storeMode(v: string | undefined): StoreMode {
  const s = (v ?? '').trim().toLowerCase();
  return s === 'dual' || s === 'db' ? s : 'blob';
}

export type RecordKind = 'account' | 'email' | 'job' | 'direction' | 'shares' | 'fix' | 'costs' | 'ear';

const ROUTES: { re: RegExp; kind: RecordKind; account?: number; job?: number }[] = [
  { re: /^writers\/accounts\/([a-z0-9]{20})\.json$/, kind: 'account', account: 1 },
  { re: /^writers\/emails\/[a-f0-9]{64}\.json$/, kind: 'email' },
  { re: /^writers\/queue\/([a-z0-9]{16})\.direction\.json$/, kind: 'direction', job: 1 },
  { re: /^writers\/queue\/([a-z0-9]{16})\.json$/, kind: 'job', job: 1 },
  { re: /^writers\/shares\.json$/, kind: 'shares' },
  { re: /^writers\/fixes\/([a-z0-9]{16})\/fx[a-z0-9]{10}\.json$/, kind: 'fix', job: 1 },
  { re: /^writers\/costs\/([a-z0-9]{16})(?:-a\d{1,3})?\.json$/, kind: 'costs', job: 1 },
  { re: /^writers\/ear\/([a-z0-9]{16})\.json$/, kind: 'ear', job: 1 },
];

/** Which records live in the database. Anything else (room media, manifests, REVIEW.json, uploads, retained work,
 *  bench, inbox) stays in Blob in every mode. */
export function route(key: string): { kind: RecordKind; accountId: string | null; jobId: string | null } | null {
  for (const r of ROUTES) {
    const m = r.re.exec(key);
    if (m) return { kind: r.kind, accountId: r.account ? m[r.account] : null, jobId: r.job ? m[r.job] : null };
  }
  return null;
}

/** The record's tenant when its key doesn't carry one (a job names its account inside the document). */
export function accountOfDoc(kind: RecordKind, doc: unknown): string | null {
  if (kind !== 'job' && kind !== 'email') return null;
  const id = doc && typeof doc === 'object' ? (doc as { accountId?: unknown }).accountId : null;
  return typeof id === 'string' && /^[a-z0-9]{20}$/.test(id) ? id : null;
}

/** Database versions travel as the same opaque "etag" string the Blob store used, so callers can't tell the
 *  difference: "db:<version>". A Blob etag never starts with "db:". */
export const dbEtag = (version: number | string) => `db:${version}`;
export function parseDbEtag(etag: string | null | undefined): number | null {
  const m = /^db:(\d{1,15})$/.exec(etag ?? '');
  return m ? Number(m[1]) : null;
}

/** Prefix listing (listAccounts, listJobIds) maps onto a kind. */
export function kindForPrefix(prefix: string): RecordKind | null {
  if (prefix === 'writers/accounts/') return 'account';
  if (prefix === 'writers/queue/') return 'job';
  return null;
}

/** Prefixes whose keys are records (listed from the database outside blob mode); any other prefix lists Blob. */
export const RECORD_PREFIXES = ['writers/accounts/', 'writers/emails/', 'writers/queue/', 'writers/fixes/', 'writers/costs/', 'writers/ear/'];
export const isRecordPrefix = (prefix: string) => RECORD_PREFIXES.some((p) => prefix.startsWith(p));
