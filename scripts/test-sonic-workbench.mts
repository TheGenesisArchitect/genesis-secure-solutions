// Unit tests for the Sonic Mastery workbench access rules (lib/sonic-workbench.ts), no server, no network, synthetic data.
// Sovi GEN-SWIS-LIVE-018 negatives: role/tenant denial, presentation withholding, slug validation, cross-tenant or
// cross-project references refused, stale data labelled (never refreshed artificially).
//   node scripts/test-sonic-workbench.mts
import { workbenchAccess, workbenchScopeOk, freshness, TENANT } from '../lib/sonic-workbench.ts';

let ok = true;
const check = (c: boolean, what: string) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };
const q = (s: string) => new URLSearchParams(s);
const staff = { staff: { role: 'reviewer' }, memberships: [] };
const agencyOwner = { staff: null, memberships: [{ tenantId: 'tenant-a', role: 'owner' }] };

check(workbenchAccess(null, q('p=prod-a')).ok === false && (workbenchAccess(null, q('p=prod-a')) as { status: number }).status === 401, 'signed out -> 401');
const c = workbenchAccess(agencyOwner, q('p=prod-a'));
check(!c.ok && c.status === 401, 'client role (agency owner, any tenant) -> denied, no internal sound evidence');
const pr = workbenchAccess(staff, q('p=prod-a&view=present'));
check(!pr.ok && pr.status === 200 && (pr.body as { withheld?: boolean }).withheld === true && !JSON.stringify(pr.body).includes('prod-a'), 'presentation view -> withheld, names nothing');
for (const bad of ['../state', 'PROD', 'a', 'x/y', 'prod.json', '%2e%2e', 'a'.repeat(41)]) {
  const r = workbenchAccess(staff, q(`p=${encodeURIComponent(bad)}`));
  check(!r.ok && r.status === 400, `bad production id rejected before it becomes a Blob key: ${JSON.stringify(bad)}`);
}
const g = workbenchAccess(staff, q('p=prod-a'));
check(g.ok && g.key === 'missioncontrol/sonicworkbench/prod-a.json', 'staff + valid id -> scoped Blob key');
const i = workbenchAccess(staff, q(''));
check(i.ok && i.key === 'missioncontrol/sonicworkbench/index.json', 'staff, no id -> index');

const ev = (tenant: string, project: string) => ({ tenant_id: tenant, project_id: project }) as never;
const doc = { schema: 'sonic.workbench/1' as const, tenant_id: TENANT, project_id: 'prod-a', events: [ev(TENANT, 'prod-a')] };
check(workbenchScopeOk(doc, 'prod-a'), 'synthetic doc in scope is served');
check(!workbenchScopeOk(doc, 'prod-b'), 'doc for another project than requested -> refused');
check(!workbenchScopeOk({ ...doc, tenant_id: 'other' }, 'prod-a'), 'doc from another tenant -> refused');
check(!workbenchScopeOk({ ...doc, events: [ev(TENANT, 'prod-a'), ev(TENANT, 'prod-b')] }, 'prod-a'), 'event referencing another project -> refused');
check(!workbenchScopeOk({ ...doc, events: [ev('other', 'prod-a')] }, 'prod-a'), 'event from another tenant -> refused');
check(!workbenchScopeOk({ ...doc, schema: undefined } as never, 'prod-a'), 'unknown schema -> refused');

const now = Date.parse('2026-12-09T12:00:00Z');
const f1 = freshness('2026-12-09T11:30:00Z', 86400, now);
check(f1.state === 'fresh' && f1.ageS === 1800, `fresh snapshot: ${f1.label}`);
const f2 = freshness('2026-12-07T11:00:00Z', 86400, now);
check(f2.state === 'stale' && /Stale/.test(f2.label) && /2d/.test(f2.label), `old snapshot labelled stale with its real age: ${f2.label}`);
const f3 = freshness('2026-12-09T11:59:00Z', 86400, now, 'HTTP 500');
check(f3.state === 'stale' && /refresh failed/.test(f3.label), `refresh failure keeps the last snapshot, labelled stale: ${f3.label}`);
check(freshness(undefined, 86400, now).state === 'unknown', 'no data -> unknown, not fresh');
console.log(ok ? 'ALL PASS' : 'SOME FAILED'); process.exit(ok ? 0 : 1);
