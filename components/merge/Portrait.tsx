// Portraits (AI-generated photos of people who do not exist, with a drawn fallback) and car drawings for the Merge demo's invented people. Drawn, never photos of real people.
import type { Look } from '@/lib/merge-demo';

export function Portrait({ look, size = 46, label, photo }: { look: Look; size?: number; label: string; photo?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (photo) return <img src={photo} alt={label} width={size} height={size} className="mg-face" style={{ width: size, height: size }} />;
  const { skin, hair, style, shirt } = look;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={label} style={{ flex: 'none', borderRadius: '50%' }}>
      <circle cx="50" cy="50" r="50" fill="#22304A" />
      {style === 'long' && <path d="M24 46 C22 22 78 22 76 46 L80 92 L20 92 Z" fill={hair} />}
      {style === 'bun' && <circle cx="50" cy="16" r="10" fill={hair} />}
      <path d="M14 100 C16 76 32 70 50 70 C68 70 84 76 86 100 Z" fill={shirt} />
      <rect x="43" y="56" width="14" height="16" rx="6" fill={skin} />
      <ellipse cx="50" cy="44" rx="19" ry="22" fill={skin} />
      {style === 'short' && <path d="M31 40 C30 22 70 22 69 40 C66 31 58 28 50 28 C42 28 34 31 31 40 Z" fill={hair} />}
      {style === 'long' && <path d="M31 42 C29 20 71 20 69 42 C64 30 56 27 50 27 C44 27 36 30 31 42 Z" fill={hair} />}
      {style === 'bun' && <path d="M31 40 C31 22 69 22 69 40 C64 30 36 30 31 40 Z" fill={hair} />}
      {style === 'curly' && <g fill={hair}>{[[34, 32], [42, 25], [50, 23], [58, 25], [66, 32], [31, 41], [69, 41]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="8" />)}</g>}
      <circle cx="43" cy="46" r="2.2" fill="#14181F" /><circle cx="57" cy="46" r="2.2" fill="#14181F" />
      <path d="M44 55 Q50 59 56 55" stroke="#14181F" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function CarSide({ color, width = 120 }: { color: string; width?: number }) {
  return (
    <svg width={width} height={width * 0.42} viewBox="0 0 120 50" aria-hidden="true" style={{ flex: 'none' }}>
      <path d="M8 36 L10 26 C12 22 18 21 26 20 L38 11 C42 8 48 7 56 7 L74 7 C82 7 88 10 94 16 L104 21 C110 22 114 26 114 32 L114 36 Z" fill={color} stroke="#0D1524" strokeWidth="1.5" />
      <path d="M42 13 C45 11 49 10 55 10 L62 10 L62 20 L33 20 Z M66 10 L74 10 C80 10 85 13 90 19 L66 20 Z" fill="#0D1524" opacity=".75" />
      <circle cx="32" cy="37" r="8" fill="#14181F" /><circle cx="32" cy="37" r="3.5" fill="#8A93A3" />
      <circle cx="92" cy="37" r="8" fill="#14181F" /><circle cx="92" cy="37" r="3.5" fill="#8A93A3" />
    </svg>
  );
}

export function Plate({ text }: { text: string }) {
  return (
    <div className="mg-plate" aria-label={`License plate ${text}, sample`}>
      <small>GEORGIA · SAMPLE</small>
      <b>{text}</b>
    </div>
  );
}

export function CarPhoto({ src, alt, height = 150, plate }: { src: string; alt: string; height?: number; plate?: string }) {
  return (
    <div className="mg-carphoto" style={{ height }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} />
      {plate && <div className="mg-carphoto-plate"><Plate text={plate} /></div>}
    </div>
  );
}
