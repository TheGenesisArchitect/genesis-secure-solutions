// Genovus Motion commissions: one production project per file in data/commissions (the brief, the stage track,
// the approval gates, the shot list, the GPU ledger). The repository holds production data only. Character art,
// takes and cuts are private studio IP: they live in private Blob storage under commissions/<slug>/ and stream
// to signed-in staff through /api/studio/commission-media.
import mesiahZion from '@/data/commissions/mesiah-zion.json';

export type StageStatus = 'done' | 'in_progress' | 'next';
export type Commission = {
  slug: string; title: string; studio: string; client: string; logline: string;
  format: { aspect: string; resolution: string; fps: number; episode_runtime_s: number; teaser_runtime_s: number };
  stages: { key: string; label: string; status: StageStatus; note: string }[];
  gates: { g: string; label: string; status: 'approved' | 'open'; date?: string }[];
  teaser: { n: number; id: string; beat: string }[];
  shots: { id: string; in: number | null; out: number | null; role: string | null; visual: string | null; line: string | null; benchmark: string | null; status: string }[];
  media: { plates: string[]; teaser: string; probes: string[] };
  ledger: { date: string; gpu: string; hours: number; usd: number; what: string }[];
  engines: { name: string; use: string; license: string }[];
  privacy: string;
  folder?: { standard: string; volume: string; path: string; tree: { dir: string; holds: string }[] };
  pieces?: { key: string; title: string; status: string; version?: string; runtime_s?: number; note: string }[];
};

const ALL: Commission[] = [mesiahZion as unknown as Commission];

export function listCommissions() { return ALL; }
export function getCommission(slug: string) { return ALL.find((c) => c.slug === slug) ?? null; }

/** Media files a commission may stream (an allowlist, so the route never serves an arbitrary Blob path). */
export function commissionMedia(c: Commission): Set<string> {
  return new Set([
    ...c.media.plates.map((p) => `plates/${p}.jpg`),
    `teaser/${c.media.teaser}`, 'teaser/poster.jpg',
    ...c.media.probes.map((p) => `motion/${p}.mp4`),
    ...c.teaser.map((t) => `teaser/keys/${t.id}.jpg`),
  ]);
}

/** Cost-plus quote from the measured GPU ledger: cost, then the studio's markup (internal cost x 1.5). */
export function gpuCost(c: Commission) {
  const usd = c.ledger.reduce((s, l) => s + l.usd, 0);
  const hours = c.ledger.reduce((s, l) => s + l.hours, 0);
  return { usd, hours, sessions: c.ledger.length };
}
