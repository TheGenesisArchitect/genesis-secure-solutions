'use client';
// Upload a script: title, file (PDF, Final Draft, Fountain) and the writer's terms. On success the receipt shows the
// SHA-256 and the time we received it (ET), so the writer can prove what they sent and when.
import { useRef, useState } from 'react';
import Link from 'next/link';
import { WRITER_UPLOAD_MAX_BYTES, WRITER_UPLOAD_TOO_LARGE } from '@/lib/writers-core';

type Receipt = { uploadId: string; title: string; original_filename: string; bytes: number; sha256: string; received_et: string; status: string };

const ACCEPT = '.pdf,.fdx,.fountain,application/pdf';
const OK_EXT = /\.(pdf|fdx|fountain)$/i;

const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} bytes`);

async function errorText(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { error?: unknown; message?: unknown };
    const e = j.error ?? j.message;
    if (typeof e === 'string' && e) return e;
  } catch { /* not JSON */ }
  if (res.status === 413) return WRITER_UPLOAD_TOO_LARGE;
  if (res.status === 401 || res.status === 403) return 'Your session has ended. Sign in again, then upload.';
  if (res.status === 415) return 'We can only take PDF, Final Draft (.fdx) or Fountain files.';
  return `The upload didn’t go through (error ${res.status}). Nothing was saved. Please try again.`;
}

export function UploadForm() {
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const errRef = useRef<HTMLDivElement>(null);

  function fail(msg: string) {
    setErr(msg);
    requestAnimationFrame(() => errRef.current?.focus());
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!title.trim()) return fail('Add your script’s title.');
    if (!file) return fail('Choose your script file.');
    if (!OK_EXT.test(file.name)) return fail('We can only take PDF, Final Draft (.fdx) or Fountain files.');
    if (!file.size) return fail('That file is empty. Please choose your script again.');
    if (file.size > WRITER_UPLOAD_MAX_BYTES) return fail(WRITER_UPLOAD_TOO_LARGE);
    if (!agree) return fail('Please read and accept the terms below.');
    const fd = new FormData();
    fd.set('file', file);
    fd.set('title', title.trim());
    fd.set('accept_terms', 'yes');
    setBusy(true);
    try {
      const res = await fetch('/api/writers/upload', { method: 'POST', body: fd });
      if (!res.ok) return fail(await errorText(res));
      const r = (await res.json().catch(() => null)) as Receipt | null;
      if (!r || typeof r.sha256 !== 'string' || typeof r.uploadId !== 'string') return fail('Your file reached us, but we didn’t get a receipt back. Please check with us before uploading it again.');
      setReceipt(r);
    } catch {
      fail('We couldn’t reach the studio. Check your connection and try again. Nothing was saved.');
    } finally {
      setBusy(false);
    }
  }

  if (receipt) {
    return (
      <section className="wr-card" aria-labelledby="wr-receipt" tabIndex={-1} ref={(n) => n?.focus()}>
        <p className="wr-eyebrow">Received</p>
        <h2 id="wr-receipt">Your script is in.</h2>
        <p className="wr-soft" style={{ margin: 0, fontSize: 16 }}>Your table read is being prepared. We&rsquo;ll email you when your room is ready.</p>
        <dl className="wr-receiptbox">
          <dt>Title</dt><dd>{receipt.title}</dd>
          <dt>File</dt><dd>{receipt.original_filename}{Number.isFinite(receipt.bytes) ? ` · ${size(receipt.bytes)}` : ''}</dd>
          <dt>Received (ET)</dt><dd>{receipt.received_et}</dd>
          <dt>SHA-256</dt><dd className="mono">{receipt.sha256}</dd>
          <dt>Receipt no.</dt><dd className="mono">{receipt.uploadId}</dd>
        </dl>
        <p className="wr-muted" style={{ margin: 0, fontSize: 14 }}>Keep this to prove what you sent and when. The SHA-256 is a fingerprint of your exact file.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button type="button" className="wr-btn" onClick={() => window.print()}>Print or save this receipt</button>
          <Link href="/writers" className="wr-btn ghost">Back to your scripts</Link>
        </div>
      </section>
    );
  }

  return (
    <form className="wr-form" onSubmit={submit} noValidate aria-describedby={err ? 'wr-up-err' : undefined}>
      {err ? <div id="wr-up-err" className="wr-alert" role="alert" tabIndex={-1} ref={errRef}>{err}</div> : null}
      <label className="wr-field" htmlFor="wr-title">
        <span>Script title</span>
        <input id="wr-title" className="wr-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required autoComplete="off" />
      </label>
      <div className="wr-field">
        <label htmlFor="wr-file"><span style={{ fontSize: 14, fontWeight: 600 }}>Your script</span></label>
        <div className="wr-drop">
          <input id="wr-file" type="file" accept={ACCEPT} required onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-describedby="wr-file-hint" />
          <small id="wr-file-hint">PDF, Final Draft (.fdx) or Fountain, up to {Math.round(WRITER_UPLOAD_MAX_BYTES / 1048576)} MB.{file ? ` Selected: ${file.name} (${size(file.size)}).` : ''}</small>
        </div>
      </div>
      <div className="wr-field">
        <label className="wr-check" htmlFor="wr-terms">
          <input id="wr-terms" type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} required aria-describedby="wr-terms-list" />
          <span>I agree to these terms:</span>
        </label>
        <ul className="wr-terms" id="wr-terms-list">
          <li>You own your script. Sending it to us changes nothing about that.</li>
          <li>Genovus never uses your script to train a model.</li>
          <li>It stays private: only you and the Genovus team working on your read can see it.</li>
          <li>You can have it deleted any time; just ask us.</li>
        </ul>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <button type="submit" className="wr-btn primary" disabled={busy} aria-busy={busy}>{busy ? 'Uploading…' : 'Upload my script'}</button>
        {busy ? <span className="wr-muted" role="status">Sending your file securely. Keep this page open.</span> : null}
      </div>
    </form>
  );
}
