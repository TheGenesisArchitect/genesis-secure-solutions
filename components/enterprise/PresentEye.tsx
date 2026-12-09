'use client';
// The discreet "hide from this presentation" eye: drawn only in presentation mode, faint until hovered, so the operator
// can hide a production, asset or window mid-meeting without leaving presentation. One click applies to the active set
// (server-side, the item leaves the payload); Shift+P opens the full panel to bring things back.
import type { VisCmd } from '@/lib/present-command';

export function PresentEye({ present, cmd, label, inline }: { present: boolean; cmd: VisCmd; label: string; inline?: boolean }) {
  if (!present) return null;
  return (
    <button type="button" className={`ps-eye ${inline ? 'inline' : ''}`} aria-label={`Hide ${label} from this presentation`} title="Hide from this presentation (Shift+P for the panel)"
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); window.dispatchEvent(new CustomEvent('genovus:present-vis', { detail: { cmd } })); }}
      onKeyDown={(e) => e.stopPropagation()}>
      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden><path fill="none" stroke="currentColor" strokeWidth="2" d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM3 3l18 18" /><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
    </button>
  );
}
