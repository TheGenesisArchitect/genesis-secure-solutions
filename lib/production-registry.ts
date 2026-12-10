// Per-production ASSET + TOOL registry (genovus.registry/1). The hand-maintained source of truth lives in the private
// Mission Control checkout (registry/productions.json, every fact with its `checked` provenance) and is published to
// private Blob as missioncontrol/registry.json. The asset workstation and the Client Workspace read ONLY this record
// for a production's assets, links, tools in use, people and delivery status: nothing is attributed by guessing (a
// production without a registry entry shows "no record yet"). Pure types + helpers, no I/O; no names in this file.

export type RegAssetKind = 'trailer' | 'cut' | 'magazine' | 'soundtrack' | 'delivery' | 'document' | 'score' | 'still';
export type RegLocation = { kind: 'local' | 'drive' | 'blob'; label: string; path?: string; drive_id?: string };
export type RegDelivery = { to: string; where?: string; at?: string; files?: number; note?: string };
export type RegTake = { id: string; title: string | null; take: string | null; duration_s: number | null; audio: string | null };
export type RegAsset = {
  id: string; kind: RegAssetKind; title: string; version?: string | null; status?: string | null; detail?: string | null;
  plays_in?: { label: string; href: string } | null;
  /** private Blob object for an in-console player (staff stream); null/absent = plays only where `plays_in` says */
  media?: { type: 'audio' | 'video'; key: string; mime?: string } | null;
  locations?: RegLocation[]; delivered?: RegDelivery[]; files?: number;
  /** staff-asserted default; the Client Workspace flag (private Blob state) overrides it */
  client_ready?: boolean; internal?: boolean; internal_why?: string | null;
  takes?: RegTake[]; checked?: string;
};
export type RegLink = { kind: 'bay' | 'client_room' | 'audit' | 'magazine' | 'drive' | 'delivery' | 'listen' | string; label: string; href?: string | null; drive_id?: string; client?: boolean; note?: string; checked?: string };
export type RegTool = { id: string; label: string; href?: string | null; external?: boolean; internal?: boolean; use?: string; checked?: string };
export type RegProduction = { title: string; summary?: string; tools?: RegTool[]; links?: RegLink[]; people?: { role: string; name: string; note?: string }[]; assets?: RegAsset[]; checked?: string };
export type RegAccount = { key: string; name: string; tenant_slug?: string | null; productions: string[]; drive?: { label: string; id: string; client?: boolean }[]; checked?: string };
export type Registry = { schema: 'genovus.registry/1'; generated_at?: string; accounts?: RegAccount[]; productions: Record<string, RegProduction> };

export const isRegistry = (x: unknown): x is Registry => !!x && typeof x === 'object' && (x as Registry).schema === 'genovus.registry/1' && typeof (x as Registry).productions === 'object';
export const driveHref = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
/** A link's address: its href, or its Drive folder. Only https: and in-app paths are ever rendered. */
export function linkHref(l: { href?: string | null; drive_id?: string }): string | null {
  const h = l.href ?? (l.drive_id ? driveHref(l.drive_id) : null);
  return h && (/^https:\/\//.test(h) || /^\/(?!\/)/.test(h)) ? h : null;
}
export const accountFor = (r: Registry | null, slug: string) => r?.accounts?.find((a) => a.productions.includes(slug)) ?? null;
