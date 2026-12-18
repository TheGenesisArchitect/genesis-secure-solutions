// Genovus Enterprise (GEN-FORGED-007): one manufactured chassis, eighteen rooms. Each room id is stable and maps to an
// actual, permission-filtered destination in this application (or an approved external room), or to an explicit
// "not built yet" state with the reason. Nothing here is a placeholder pretending to work.
import { get } from '@vercel/blob';
import { DEPARTMENTS } from '@/lib/brain';

export type RoomGroup = 'Command' | 'Creative' | 'Experience' | 'Systems';
export type Room = {
  id: string; name: string; group: RoomGroup; character: string; accent: string; line: string; glyph: string;
  /** 'here' = rendered inside the Enterprise shell; 'route' = existing page in this app; 'external' = approved room elsewhere; 'none' = not built */
  kind: 'here' | 'route' | 'external' | 'none'; href?: string; status: string; modules: string[];
};

export const ROOMS: Room[] = [
  { id: 'mission', name: 'Mission Control', group: 'Command', character: 'Executive cockpit', accent: '#E6AD79', glyph: '⌘', line: 'See the enterprise at a glance.', kind: 'here', status: 'Live', modules: ['Mission registry', 'Capacity', 'Order queue', 'Live activity'] },
  { id: 'swis', name: 'Engineering Chamber', group: 'Command', character: 'Precision architectural laboratory', accent: '#8CB7CF', glyph: '◇', line: 'See the idea become reality.', kind: 'here', status: 'Live', modules: ['Blueprint', 'Digital twin', 'Integration evidence', 'Verified routes'] },
  { id: 'agents', name: 'Agent Universe', group: 'Command', character: 'Intelligence observatory', accent: '#D5AC81', glyph: '◎', line: 'See accountable work and dependencies.', kind: 'here', status: 'Live', modules: ['Agent identities', 'Worker leases', 'Overlap proof', 'Attempts'] },
  { id: 'notes', name: 'Helix Notes', group: 'Command', character: 'Action inbox', accent: '#E8B86B', glyph: '✦', line: 'Every note Helix takes gets a move.', kind: 'here', status: 'Live', modules: ['Plan it', 'Send to an agent', 'Approve the order', 'Start · Done · Dismiss'] },
  { id: 'motion', name: 'Motion Studio', group: 'Creative', character: 'Cinematic production floor', accent: '#A9B5CF', glyph: '▣', line: 'Develop cinematic worlds.', kind: 'route', href: '/console/studio', status: 'Existing studio', modules: ['Projects', 'Cast', 'Bible', 'Library'] },
  { id: 'editorial', name: 'Editorial Bridge', group: 'Creative', character: 'Professional editing console', accent: '#93B9DB', glyph: '▤', line: 'Every frame has purpose.', kind: 'here', status: 'Live · synthetic fixture (no client media yet)', modules: ['Media registry', 'Relational intelligence', 'Native timeline'] },
  { id: 'sound', name: 'Sound Suite', group: 'Creative', character: 'Mastering instrument · Sonic Forge', accent: '#B6A3D6', glyph: '≋', line: 'Make emotion audible.', kind: 'here', status: 'Live: FORGE-001 instrument, Score Map, audition library', modules: ['FORGE-001', 'Score Map', 'Audition library'] },
  { id: 'studios', name: 'Studios', group: 'Creative', character: 'Content production atelier', accent: '#D8A3A7', glyph: '▶', line: 'From camera to campaign.', kind: 'route', href: '/console/studio/unedit', status: 'Existing Unedit workspace', modules: ['Ingest', 'Discovery', 'Format adaptation'] },
  { id: 'client', name: 'Client Workspace', group: 'Experience', character: 'What each client sees, and everything they sent us', accent: '#C3A6D8', glyph: '▥', line: 'One portfolio record per client: the client’s view, the staff overlay, requests and visits.', kind: 'here', status: 'Client Workspace (asset + tool registry) · Project Grid (synthetic)', modules: ['Client view + staff overlay', 'Client-ready switches', 'Requests + notes inbox', 'Files'] },
  { id: 'writers', name: "Writer's Room", group: 'Experience', character: 'Multi-tenant table-read press', accent: '#E2A98B', glyph: '✎', line: 'Every writer, every room, every cost.', kind: 'here', status: 'Live: room registry, cockpit, guarded release, room KPIs (staff only)', modules: ['Room registry', 'Needs you', 'Writer pages', 'Room cockpit', 'Guarded release', 'Room KPIs'] },
  { id: 'audience', name: 'Audience', group: 'Experience', character: 'Commercial intelligence instrument', accent: '#91C6B1', glyph: '◉', line: 'Let audience response inform creation.', kind: 'none', status: 'Not built: architecture planning only; no public posting or commerce', modules: ['Catalog', 'Analytics', 'Opportunity radar'] },
  { id: 'intelliware', name: 'Intelliware', group: 'Experience', character: 'Product design atelier', accent: '#DAB38D', glyph: '◈', line: 'Build intelligence into every product.', kind: 'route', href: '/console', status: 'Existing agency platform', modules: ['Product portfolio', 'Capability registry'] },
  { id: 'data', name: 'Data Center', group: 'Systems', character: 'Industrial execution station', accent: '#A6B9C7', glyph: '▦', line: 'Measure capacity and execution.', kind: 'here', status: 'Live: 3D Hall + execution figures (full Data Center in Classic)', modules: ['Hall', 'Execution', 'Cost per approved second'] },
  { id: 'tools', name: 'Tool Room', group: 'Systems', character: 'Metrology and research lab', accent: '#D7C09A', glyph: '⊕', line: 'Test, refine and retain techniques.', kind: 'route', href: '/console/datacenter?tab=recipes', status: 'Recipe library (Data Center)', modules: ['Recipes', 'Evaluations'] },
  { id: 'memory', name: 'Memory Theater', group: 'Systems', character: 'Optical archival gallery', accent: '#A9ACDA', glyph: '◫', line: 'Understand what the enterprise has learned.', kind: 'route', href: '/console/helix/knows', status: 'Helix memory (what Helix knows)', modules: ['Working memory', 'Decision history'] },
  { id: 'commercial', name: 'Commercial', group: 'Systems', character: 'Executive commercial instrument', accent: '#A9C7B5', glyph: '◇', line: 'Translate capability into value.', kind: 'route', href: '/console/growth', status: 'Growth & financials (money roles only)', modules: ['Intake', 'Quotes'] },
  { id: 'capture', name: 'Capture', group: 'Systems', character: 'Public-sector capture board', accent: '#C9A36A', glyph: '⌖', line: 'Get registered, see every deadline, choose what to bid.', kind: 'here', status: 'Live: GSS readiness + Gantt (real USAspending re-competes); bid feeds next', modules: ['Readiness', 'Capture Gantt', 'Bid feed'] },
  { id: 'governance', name: 'Governance', group: 'Systems', character: 'Secure verification vault', accent: '#D2B38F', glyph: '▧', line: 'Protect trust and creative authority.', kind: 'route', href: '/console/audit', status: 'Audit log', modules: ['Access policy', 'Approval history', 'Audit evidence'] },
];
export const roomById = (id?: string) => ROOMS.find((r) => r.id === id);
/** Every Enterprise room as a page Helix may open (text, voice and Ctrl+K share this list). */
export const enterprisePages = () => [
  ...ROOMS.filter((r) => r.kind !== 'none').map((r) => ({ label: `Enterprise · ${r.name}`, href: `/console/enterprise/${r.id}` })),
  // each department's drawer in the Agent Universe, and the Helix core
  ...DEPARTMENTS.map((d) => ({ label: `Agent Universe · ${d.name} department`, href: `/console/enterprise/agents?open=${d.id}` })),
  { label: 'Agent Universe · Helix core', href: '/console/enterprise/agents?open=helix' },
];

export type SwisState = 'planned' | 'building' | 'integrated' | 'validating' | 'operational' | 'blocked' | 'failed' | 'rolled_back' | 'stale' | 'unknown';
export type SwisComponent = {
  id: string; layer: number; side: 'backend' | 'frontend'; name: string; what: string; state: SwisState; why?: string; check?: string | null;
  evidence_count?: number; health?: { url: string; status: number | null; ok: boolean; ms: number; at: string; proves?: string } | null;
  orders?: { order: string; state: string; worker: string | null; last_beat: string | null }[];
  evidence?: { kind: string; title: string; ref?: string; repo?: string; at?: string; level: string; stale?: boolean }[];
};
export type Swis = {
  generated_at: string; contract: string; mode?: string; layers: string[]; components: SwisComponent[];
  /** staff only, from the private snapshot: open operator decisions and links to approved client rooms */
  decisions?: { title: string; why: string }[]; links?: Record<string, string>;
};

export async function loadSwis(view: 'staff' | 'present'): Promise<Swis | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    const res = await get(view === 'present' ? 'missioncontrol/swis_show.json' : 'missioncontrol/swis.json', { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return JSON.parse(await new Response(res.stream).text()) as Swis;
  } catch {
    return null;
  }
}
