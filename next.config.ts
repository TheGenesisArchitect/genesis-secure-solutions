import type { NextConfig } from 'next';

// Everything here is an internal preview or a private client page, so nothing is indexed yet.
// Content Security Policy for production. Pages and the baked templates use inline scripts and styles, so
// those are allowed from this origin only; nothing loads from other sites except images over https.
const CSP = [
  "default-src 'self'",
  // Cloudflare Turnstile, the bot check on the public forms (its script, and the frame it draws in).
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "frame-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  // Unedit's review card plays clips straight from private Blob through short-lived presigned links.
  "media-src 'self' blob: https://*.private.blob.vercel-storage.com",
  "font-src 'self'",
  // Helix voice (Gemini Live), and the Studio's direct-to-Blob uploads (@vercel/blob/client: recorded takes, files).
  "connect-src 'self' wss://generativelanguage.googleapis.com https://vercel.com/api/blob/",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');
// The Merge carpool demo (/pilot/merge) draws a live map: vector tiles and fonts from OpenFreeMap, MapLibre's
// web workers (blob:), and the visitor's own GPS position when they tap the location button.
const MERGE_CSP = CSP
  .replace("connect-src 'self'", "connect-src 'self' https://tiles.openfreemap.org")
  .concat("; worker-src 'self' blob:; child-src blob:");
const mergeHeaders = process.env.NODE_ENV === 'production'
  ? [
      { key: 'Content-Security-Policy', value: MERGE_CSP },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(self)' },
    ]
  : [];
const securityHeaders = process.env.NODE_ENV === 'production'
  ? [
      { key: 'Content-Security-Policy', value: CSP },
      { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
      // Camera for the Studio's Finish dialogue recorder (Act-Two), microphone for Helix voice; this site only.
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
    ]
  : [];

const nextConfig: NextConfig = {
  // The thumbnail renderer reads the brand fonts and mark from disk.
  outputFileTracingIncludes: {
    '/api/studio/thumb/[id]': ['./lib/fonts/*.woff', './public/brand/genovus/genovus-egg.svg'],
    // The episode render: a bundled ffmpeg binary plus the brand fonts and egg for cards and captions.
    '/api/studio/render/[code]': ['./node_modules/ffmpeg-static/ffmpeg*', './lib/fonts/*.woff', './public/brand/genovus/genovus-egg.svg'],
    // Unedit: ffmpeg for clips, audio and stills; the brand font as TTF for burned-in captions (libass), WOFF for thumbnails.
    // Unedit Pro: the Remotion bundle it uploads into a Vercel Sandbox per render (built from Genovus Motion).
    '/api/studio/unedit/[id]/step': ['./node_modules/ffmpeg-static/ffmpeg*', './lib/fonts/*.ttf', './lib/fonts/*.woff', './remotion/unedit-pro/**/*'],
    // Episode Pro's part workers: ffmpeg (framing, grade and encode) and, for text behind the speaker, the cut-out's
    // WebAssembly runtime (the MODNet model itself downloads from private Blob on first use).
    '/api/studio/unedit/[id]/part/[k]': ['./node_modules/ffmpeg-static/ffmpeg*', './node_modules/onnxruntime-web/dist/ort.node.min.mjs', './node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', './node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', './node_modules/onnxruntime-web/package.json'],
  },
  // ffmpeg-static resolves its binary path at runtime; keep it out of the bundle so the path stays real.
  // Remotion's renderer and its Vercel Sandbox driver load native binaries and the sandbox SDK at runtime.
  serverExternalPackages: ['ffmpeg-static', '@remotion/vercel', '@remotion/renderer', '@vercel/sandbox', 'onnxruntime-web'],
  poweredByHeader: false,
  // Friendly doors under the genovus.io mothership: app. for agencies, partners. for carriers. Everything
  // lives on genovus.io itself so one sign-in covers the whole ecosystem.
  async redirects() {
    return [
      { source: '/:path*', has: [{ type: 'host', value: 'app.genovus.io' }], destination: 'https://genovus.io/app/:path*', permanent: true },
      { source: '/:path*', has: [{ type: 'host', value: 'partners.genovus.io' }], destination: 'https://genovus.io/network', permanent: true },
      { source: '/:path*', has: [{ type: 'host', value: 'www.genovus.io' }], destination: 'https://genovus.io/:path*', permanent: true },
      // The Writer's Room lives at /writers (operator, 2026-12-12); the older name redirects for good.
      { source: '/writers-room', destination: '/writers', permanent: true },
      { source: '/writers-room/:path*', destination: '/writers', permanent: true },
    ];
  },
  async rewrites() {
    return [
      { source: '/film', destination: '/film/index.html' },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          ...securityHeaders,
        ],
      },
      { source: '/w/:path*', headers: [{ key: 'Cache-Control', value: 'private, max-age=3600' }] },
      // Must come after the site-wide rule so these values replace its CSP and Permissions-Policy.
      ...(mergeHeaders.length ? [{ source: '/pilot/merge/:path*', headers: mergeHeaders }, { source: '/pilot/merge', headers: mergeHeaders }] : []),
      // Site media (films, posters, screens, tour stills, brand, fonts): browsers keep them an hour and then
      // show the cached copy while checking for a newer one, instead of re-asking on every visit. These names
      // aren't hashed, so a replaced file reaches returning visitors within the hour.
      ...['/site/:path*', '/tour/:file(.+\\.(?:jpg|png|webp))', '/brand/:path*', '/fonts/:path*'].map((source) => ({
        source,
        headers: [{ key: 'Cache-Control', value: 'public, max-age=3600, stale-while-revalidate=86400' }],
      })),
    ];
  },
};

export default nextConfig;
