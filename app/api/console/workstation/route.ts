// Asset workstation payload (ENT-ASSET-WS-BUILD). Staff only, read-only, one production per call: GET ?p=<slug>.
// A trimmed summary of private Blob records the console already holds, so the workstation never downloads the whole
// Sonic Mastery workbench (stems, peaks, contract events) just to draw a glance:
//   missioncontrol/sonicworkbench/<slug>.json  score versions: lint loudness, findings, blind CSI (null until a person scores)
//   missioncontrol/registry.json               the asset + tool registry (genovus.registry/1): this production's assets,
//                                              links (bay, client room, Drive, delivery), tools in use, people, and its
//                                              soundtrack takes (from that production's OWN Sound media manifest).
//                                              Nothing is attributed by URL any more: a client-room address that is a
//                                              prefix of every room (the site root) once handed one title another's album.
//   missioncontrol/sonicforge.json             take details (status, loudness) for takes the registry names
//   clientworkspace/<account>/state.json       Client Workspace overlay: client-ready ids, unread notes, last visit
// `?view=present` returns nothing about any production (fail closed): the presentation workstation reads only the
// presentation projection.
import { NextResponse } from 'next/server';
import { get } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import type { WsPayload, WsTake, WsVersion } from '@/lib/asset-workstation';
import { accountFor, isRegistry, linkHref } from '@/lib/production-registry';
import { workstationClientOverlay } from '@/lib/client-workspace-server';
import { withFixture, wsMediaFixture } from '@/lib/workstation-media-dev';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };
const SLUG = /^[a-z0-9-]{1,40}$/;

async function blobJson<T>(key: string): Promise<T | null> {
  try {
    const res = await get(key, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return JSON.parse(await new Response(res.stream).text()) as T;
  } catch { return null; }
}

type RawVersion = {
  id: string; built_at?: string; duration_s?: number; output_sha256?: string; csi?: number | null; csi_status?: string;
  lint?: { I?: number; TP?: number; blocked?: boolean; findings?: unknown[] };
  loudness?: { I_LUFS?: number; TP_dBTP?: number; LRA_LU?: number }; mono?: { flag?: boolean };
  peaks?: { mix?: number[] };
};
type RawBench = { generated_at?: string; production?: { slug?: string }; project_id?: string; selected?: string; versions?: RawVersion[]; stages?: { id: string; label: string; status: string }[]; csi?: { rubric?: string } };
type RawForge = { album?: string | { title?: string }; auditions?: { id: string; title: string; track?: string; take?: string; status?: string; duration_s?: number; lufs?: number; true_peak?: number; listen?: string }[] };

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Downsample a peak envelope to at most `k` bins (max per bin) for the window's waveform. */
const shrink = (xs: number[] | undefined, k = 120) => {
  if (!xs?.length) return null;
  const step = Math.max(1, Math.ceil(xs.length / k));
  const out: number[] = [];
  for (let i = 0; i < xs.length; i += step) out.push(Math.max(...xs.slice(i, i + step).map((x) => (typeof x === 'number' ? x : 0))));
  return out;
};

export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401, headers: H });
  const q = new URL(req.url).searchParams;
  if (q.get('view') === 'present') return NextResponse.json({ withheld: true }, { headers: H });
  const slug = q.get('p') ?? '';
  if (!SLUG.test(slug)) return NextResponse.json({ error: 'bad production' }, { status: 400, headers: H });
  if (!process.env.BLOB_READ_WRITE_TOKEN) return NextResponse.json({ error: 'not connected' }, { status: 503, headers: H });

  const [bench, forge, rawReg] = await Promise.all([
    blobJson<RawBench>(`missioncontrol/sonicworkbench/${slug}.json`),
    blobJson<RawForge>('missioncontrol/sonicforge.json'),
    blobJson<unknown>('missioncontrol/registry.json'),
  ]);
  const registry = isRegistry(rawReg) ? withFixture(rawReg, wsMediaFixture()) : null;   // the fixture is local-dev only
  const reg = registry?.productions[slug] ?? null;
  const acct = accountFor(registry, slug);
  const regLink = (kind: string) => { const l = reg?.links?.find((x) => x.kind === kind); return l ? linkHref(l) : null; };
  const room = regLink('client_room');
  const benchOk = bench && (bench.production?.slug ?? bench.project_id) === slug;   // scope check: the file is about this production
  const versions: WsVersion[] = benchOk ? (bench.versions ?? []).map((x) => ({
    id: String(x.id), built_at: x.built_at ?? null, duration_s: n(x.duration_s),
    lufs: n(x.lint?.I ?? x.loudness?.I_LUFS), tp: n(x.lint?.TP ?? x.loudness?.TP_dBTP), lra: n(x.loudness?.LRA_LU),
    findings: Array.isArray(x.lint?.findings) ? x.lint!.findings!.length : null, blocked: typeof x.lint?.blocked === 'boolean' ? x.lint.blocked : null,
    csi: n(x.csi), csi_status: x.csi_status ?? null, mono_flag: typeof x.mono?.flag === 'boolean' ? x.mono.flag : null, output_sha: x.output_sha256 ?? null,
  })) : [];
  const selected = benchOk ? bench.selected ?? null : null;
  const sel = benchOk ? (bench.versions ?? []).find((x) => x.id === selected) : undefined;

  // Takes belong to this production only when ITS registry entry lists them (from its own Sound media manifest).
  const named = new Map((reg?.assets ?? []).filter((a) => a.kind === 'soundtrack').flatMap((a) => a.takes ?? []).map((t) => [t.id, t]));
  const takes: WsTake[] = [...named.values()].map((t) => {
    const a = (forge?.auditions ?? []).find((x) => x.id === t.id);
    return {
      id: t.id, title: t.title ?? a?.title ?? t.id, track: a?.track ?? null, take: t.take ?? a?.take ?? null, status: a?.status ?? (t.audio ? 'rendered' : null),
      duration_s: n(t.duration_s ?? a?.duration_s), lufs: n(a?.lufs), tp: n(a?.true_peak), listen: a?.listen ?? null,
      audio: /^[A-Z0-9]{3,8}$/.test(t.id) && t.audio ? `/api/console/sonicforge/audio?id=${t.id}` : null,
    };
  });
  const magazine = regLink('magazine');
  const album = takes.length ? (typeof forge?.album === 'string' ? forge.album : forge?.album?.title ?? null) : null;
  const client = acct ? await workstationClientOverlay(acct.key, slug, reg).catch(() => null) : null;

  const body: WsPayload = {
    slug, room, magazine, album, takes, reg, client, role: v.staff.role,
    account: acct ? { name: acct.name, drive: acct.drive ?? [] } : null,
    sound: versions.length ? { generated_at: bench!.generated_at ?? null, selected, versions, stages: (bench!.stages ?? []).map((s) => ({ id: s.id, label: s.label, status: s.status })), csi_rubric: bench!.csi?.rubric ?? null, peaks: shrink(sel?.peaks?.mix) } : null,
  };
  return NextResponse.json(body, { headers: H });
}
