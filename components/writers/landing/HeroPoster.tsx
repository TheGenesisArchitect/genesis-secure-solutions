// The hero poster: an original typographic composition (no photos, no film stills, no people). A screenplay page in
// mono type; its one line of dialogue lifts off the page and turns into a voice waveform in the Genovus orange light,
// with the real golden egg (public/brand/genovus/genovus-egg.svg) as the glow source. Pure markup + inline SVG: no
// image request, nothing to decode, so it never holds up the page.

// Deterministic "voice" envelope for the waveform (same every render: no hydration or layout shift).
const BARS = Array.from({ length: 56 }, (_, k) => {
  const t = k / 55;
  const env = Math.sin(Math.PI * t) ** 0.7;
  const wob = 0.55 + 0.45 * Math.abs(Math.sin(k * 1.7) * Math.cos(k * 0.43));
  return Math.max(0.06, env * wob);
});

export function HeroPoster() {
  return (
    <div className="wrl-poster" role="img" aria-label="Poster: a script page whose line of dialogue lifts off the page and becomes a voice">
      <div className="wrl-poster-page" aria-hidden="true">
        <p className="slug">INT. FRONT HALL &ndash; NIGHT</p>
        <p className="act">Rain on the glass. The door opens. Neither of them moves.</p>
        <p className="cue">HER</p>
        <p className="dlg lift">I knew you&rsquo;d come back.</p>
        <p className="par">(beat)</p>
        <p className="act dim">He doesn&rsquo;t answer. He doesn&rsquo;t have to.</p>
        <p className="act dim short">&nbsp;</p>
      </div>
      <svg className="wrl-poster-wave" viewBox="0 0 560 120" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="wrl-wave" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#ffcf6b" stopOpacity=".15" />
            <stop offset=".45" stopColor="#ff8a3d" />
            <stop offset="1" stopColor="#e8590c" stopOpacity=".25" />
          </linearGradient>
        </defs>
        {BARS.map((h, k) => (
          <rect key={k} x={k * 10 + 2} y={60 - h * 56} width="5" height={h * 112} rx="2.5" fill="url(#wrl-wave)" />
        ))}
      </svg>
      <img className="wrl-poster-egg" src="/brand/genovus/genovus-egg.svg" alt="" aria-hidden="true" width="78" height="100" decoding="async" fetchPriority="low" />
      <span className="wrl-poster-tag" aria-hidden="true">TABLE READ · TAKE 1</span>
    </div>
  );
}
