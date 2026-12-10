'use client';
// The Helix rail (Enterprise console): Helix lives IN the right column instead of a drawer over the console.
// The conversation and the voice session are rendered once, by the console layout's HelixDock, into one stable DOM node
// (railHost). The Enterprise page moves that node into its right column when it mounts. Changing rooms remounts the
// page, but moving a DOM node keeps React state, so the thread, the voice socket and the microphone carry on.
import { useLayoutEffect, useRef } from 'react';

let host: HTMLDivElement | null = null;

/** The one node the rail's conversation and voice render into (client only). */
export function railHost(): HTMLDivElement {
  if (!host) { host = document.createElement('div'); host.className = 'hxr-host'; host.dataset.helixSelf = '1'; }
  return host;
}

/** Paths where Helix sits in the right column instead of the classic drawer. */
export const railPath = (path: string) => path === '/console/enterprise' || path.startsWith('/console/enterprise/');

/** Voice state the rail shows outside the voice bar (mic button, pulse on the folded strip). */
export type RailVoice = { phase: 'idle' | 'connecting' | 'live' | 'ended' | 'error'; speaking: boolean; micOn: boolean; ptt: boolean };
export const RAIL_VOICE = 'genovus:helix-voice';
/** Ask the rail's voice session to start, hold or release push-to-talk, or toggle the mic. */
export const RAIL_VOICE_CMD = 'genovus:helix-voice-cmd';
export const voiceCmd = (cmd: 'start' | 'hold' | 'release' | 'mute') => window.dispatchEvent(new CustomEvent(RAIL_VOICE_CMD, { detail: { cmd } }));

/** Where the rail's conversation shows up inside the Enterprise right column. */
export function HelixRailSlot({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current, h = railHost();
    if (!el) return;
    el.appendChild(h);
    return () => { if (h.parentNode === el) el.removeChild(h); };
  }, []);
  return <div ref={ref} className={className} />;
}
