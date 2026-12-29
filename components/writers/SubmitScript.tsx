'use client';
// Submit a script: title, format, file (PDF, Final Draft, Fountain or Word, up to 50 MB) and the writer's terms. The
// file goes straight from the browser to private storage with a one-time signed token (the server reserves a Tier 1
// slot before issuing it), then the server re-checks the stored file, records its SHA-256 and queues the read.
// Every stage shows as a live step; any refusal is shown in plain words, never a frozen spinner.
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { put } from '@vercel/blob/client';
import { DIRECT_UPLOAD_MAX_BYTES, DIRECT_UPLOAD_TOO_LARGE, FORMAT_LABEL, PROJECT_FORMATS, SOURCE_CT, randomId, uploadKey, type ProjectFormat, type SourceExt } from '@/lib/writers-accounts';
import { UpgradePrompt } from './UpgradePrompt';
import { QuoteCard, type QuoteChoice } from './QuoteCard';

const ACCEPT = '.pdf,.fdx,.fountain,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const EXT = /\.(pdf|fdx|fountain|docx)$/i;
const MULTIPART_FROM = 8 * 1024 * 1024;
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} bytes`);

type Phase = 'idle' | 'check' | 'upload' | 'verify' | 'done';
const PHASES: { id: Exclude<Phase, 'idle'>; label: string }[] = [
  { id: 'check', label: 'Checking your file' },
  { id: 'upload', label: 'Sending it securely' },
  { id: 'verify', label: 'Verifying and fingerprinting' },
  { id: 'done', label: 'Received and queued for reading' },
];
type Receipt = { title: string; format: ProjectFormat; source: { name: string; bytes: number; sha256: string }; createdAt: string };

async function errorOf(res: Response, fallback: string): Promise<{ msg: string; upgrade: boolean }> {
  try {
    const j = (await res.json()) as { error?: unknown; upgrade?: unknown };
    if (typeof j.error === 'string' && j.error) return { msg: j.error, upgrade: j.upgrade === true || res.status === 402 };
  } catch { /* not JSON */ }
  if (res.status === 401) return { msg: 'Your session has ended. Sign in again, then submit.', upgrade: false };
  return { msg: `${fallback} (error ${res.status}).`, upgrade: res.status === 402 };
}

export function SubmitScript({ accountId, used, quota, upgradeRequested }: { accountId: string; used: number; quota: number; upgradeRequested: boolean }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState<ProjectFormat | ''>('');
  const [file, setFile] = useState<File | null>(null);
  const [agree, setAgree] = useState(false);
  const quoteRef = useRef<QuoteChoice | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [failedAt, setFailedAt] = useState<Phase | null>(null);
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [quotaHit, setQuotaHit] = useState(used >= quota);
  const [pending, setPending] = useState<string | null>(null); // projectId uploaded but not yet verified (retry finalize)
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const errRef = useRef<HTMLDivElement>(null);
  const busy = phase !== 'idle' && phase !== 'done' && !failedAt;

  function fail(at: Phase, msg: string) {
    setFailedAt(at);
    setErr(msg);
    requestAnimationFrame(() => errRef.current?.focus());
  }

  async function finalize(projectId: string) {
    setPhase('verify'); setFailedAt(null); setErr(null);
    let res: Response;
    try {
      res = await fetch('/api/writers/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'finalize', projectId, quote: quoteRef.current }) });
    } catch {
      return fail('verify', 'Your file arrived, but we couldn’t reach the studio to confirm it. Check your connection and press Try again.');
    }
    if (!res.ok) {
      const e = await errorOf(res, 'We couldn’t verify your file');
      if (e.upgrade) setQuotaHit(true);
      // 409 / 5xx: the file may still be fine, so keep it and let the writer retry; refusals (4xx) were discarded.
      if (res.status === 409 || res.status >= 500) setPending(projectId); else setPending(null);
      return fail('verify', e.msg);
    }
    const j = (await res.json().catch(() => null)) as { project?: Receipt | null } | null;
    if (!j?.project?.source?.sha256) return fail('verify', 'Your file arrived, but we didn’t get a receipt back. Please check your projects before sending it again.');
    setPending(null);
    setReceipt(j.project);
    setPhase('done');
    // The last allowed upload (e.g. 3 of 3): don't refresh. The server page would now render the upgrade notice in
    // place of this component and the receipt would vanish. The receipt shows first; the next visit to
    // /writers/upload shows the upgrade notice.
    if (used + 1 < quota) router.refresh();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setFailedAt(null); setPct(0);
    setPhase('check');
    const ext = (EXT.exec(file?.name ?? '')?.[1] ?? '').toLowerCase() as SourceExt | '';
    if (!title.trim()) return fail('check', 'Add your script’s title.');
    if (!format) return fail('check', 'Choose the format: feature film, TV pilot or stage play.');
    if (!file) return fail('check', 'Choose your script file.');
    if (!ext) return fail('check', 'We can take PDF, Final Draft (.fdx), Fountain (.fountain) or Word (.docx) files.');
    if (!file.size) return fail('check', 'That file is empty. Please choose your script again.');
    if (file.size > DIRECT_UPLOAD_MAX_BYTES) return fail('check', DIRECT_UPLOAD_TOO_LARGE);
    if (!agree) return fail('check', 'Please read and accept the terms below.');

    setPhase('upload');
    const projectId = randomId(16);
    const pathname = uploadKey(accountId, projectId, ext);
    let token: string;
    try {
      const res = await fetch('/api/writers/upload-token', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'blob.generate-client-token', payload: { pathname, multipart: file.size >= MULTIPART_FROM, clientPayload: JSON.stringify({ title: title.trim(), format, accept_terms: 'yes', name: file.name }) } }),
      });
      if (!res.ok) {
        const er = await errorOf(res, 'We couldn’t start the upload');
        if (er.upgrade) setQuotaHit(true);
        return fail('upload', er.msg);
      }
      const j = (await res.json()) as { clientToken?: unknown };
      if (typeof j.clientToken !== 'string') return fail('upload', 'We couldn’t start the upload. Please try again.');
      token = j.clientToken;
    } catch {
      return fail('upload', 'We couldn’t reach the studio. Check your connection and try again. Nothing was saved.');
    }
    try {
      await put(pathname, file, {
        access: 'private', token, contentType: SOURCE_CT[ext], multipart: file.size >= MULTIPART_FROM,
        onUploadProgress: (p) => setPct(Math.round(p.percentage)),
      });
    } catch {
      // free the reserved slot right away (it would also lapse on its own)
      fetch('/api/writers/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'abandon', projectId }) }).catch(() => {});
      return fail('upload', 'The upload was interrupted before it finished. Nothing was saved, and it didn’t use a submission. Please try again.');
    }
    await finalize(projectId);
  }

  if (quotaHit && !(phase === 'done' && receipt)) return <UpgradePrompt quota={quota} requested={upgradeRequested} message={err} />;

  if (phase === 'done' && receipt) {
    return (
      <section className="wr-card" aria-labelledby="wr-receipt" tabIndex={-1} ref={(n) => n?.focus()}>
        <p className="wr-eyebrow">Received</p>
        <h2 id="wr-receipt">{receipt.title} is in production.</h2>
        <p className="wr-soft" style={{ margin: 0, fontSize: 16 }}>We&rsquo;re reading your script now. Follow each step from your project shelf; your room opens there when it&rsquo;s ready.</p>
        <dl className="wr-receiptbox">
          <dt>Title</dt><dd>{receipt.title}</dd>
          <dt>Format</dt><dd>{FORMAT_LABEL[receipt.format]}</dd>
          <dt>File</dt><dd>{receipt.source.name} · {size(receipt.source.bytes)}</dd>
          <dt>SHA-256</dt><dd className="mono">{receipt.source.sha256}</dd>
        </dl>
        <p className="wr-muted" style={{ margin: 0, fontSize: 14 }}>The SHA-256 is a fingerprint of your exact file. Keep it to prove what you sent and when.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <Link href="/writers" className="wr-btn primary">See your projects</Link>
          <button type="button" className="wr-btn ghost" onClick={() => window.print()}>Print or save this receipt</button>
        </div>
      </section>
    );
  }

  const order = PHASES.map((p) => p.id);
  const at = failedAt ?? phase;
  return (
    <form className="wr-form" onSubmit={submit} noValidate aria-describedby={err ? 'wr-up-err' : undefined}>
      <p className="wr-muted" style={{ margin: 0 }}>Submission {Math.min(used + 1, quota)} of {quota} on your plan.</p>
      <label className="wr-field" htmlFor="wr-title">
        <span>Script title</span>
        <input id="wr-title" className="wr-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required autoComplete="off" disabled={busy} />
      </label>
      <fieldset className="wr-field wr-formats" disabled={busy}>
        <legend>Format</legend>
        <div className="wr-seg">
          {PROJECT_FORMATS.map((f) => (
            <label key={f} className={format === f ? 'on' : ''}>
              <input type="radio" name="format" value={f} checked={format === f} onChange={() => setFormat(f)} required />
              <span>{FORMAT_LABEL[f]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="wr-field">
        <label htmlFor="wr-file"><span style={{ fontSize: 14, fontWeight: 600 }}>Your script</span></label>
        <div className="wr-drop">
          <input id="wr-file" type="file" accept={ACCEPT} required disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-describedby="wr-file-hint" />
          <small id="wr-file-hint">PDF, Final Draft (.fdx), Fountain or Word (.docx), up to 50 MB.{file ? ` Selected: ${file.name} (${size(file.size)}).` : ''}</small>
        </div>
      </div>
      <QuoteCard format={format} file={file} onChange={(c) => { quoteRef.current = c; }} />
      <div className="wr-field">
        <label className="wr-check" htmlFor="wr-terms">
          <input id="wr-terms" type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} required disabled={busy} aria-describedby="wr-terms-list" />
          <span>I agree to these terms:</span>
        </label>
        <ul className="wr-terms" id="wr-terms-list">
          <li>You own your script. Sending it to us changes nothing about that.</li>
          <li>Genovus never uses your script to train a model.</li>
          <li>It stays private: only you and the Genovus team preparing your read can see it.</li>
          <li>You can have it deleted any time; just ask us.</li>
        </ul>
      </div>

      {phase !== 'idle' ? (
        <ol className="wr-progress" aria-label="Upload progress">
          {PHASES.map((p) => {
            const k = order.indexOf(p.id), cur = order.indexOf(at as Exclude<Phase, 'idle'>);
            const state = failedAt && p.id === failedAt ? 'failed' : k < cur || (phase === 'done' && k === cur) ? 'done' : k === cur ? 'current' : 'todo';
            return (
              <li key={p.id} className={state} aria-current={state === 'current' ? 'step' : undefined}>
                <span className="dot" aria-hidden="true" />
                <span>{p.label}{p.id === 'upload' && state === 'current' ? ` · ${pct}%` : ''}</span>
                <span className="sr-only">{state === 'failed' ? ' (stopped)' : state === 'done' ? ' (done)' : state === 'current' ? ' (in progress)' : ''}</span>
              </li>
            );
          })}
        </ol>
      ) : null}
      <div role="status" aria-live="polite" className="sr-only">{busy ? `${PHASES.find((p) => p.id === phase)?.label ?? ''}${phase === 'upload' ? `, ${pct} percent` : ''}` : ''}</div>
      {phase === 'upload' && !failedAt ? <div className="wr-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div> : null}
      {err ? <div id="wr-up-err" className="wr-alert" role="alert" tabIndex={-1} ref={errRef}>{err}</div> : null}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        {pending && failedAt === 'verify' ? (
          <button type="button" className="wr-btn primary" onClick={() => finalize(pending)}>Try again</button>
        ) : (
          <button type="submit" className="wr-btn primary" disabled={busy} aria-busy={busy}>{busy ? 'Submitting…' : 'Submit my script'}</button>
        )}
        {busy ? <span className="wr-muted">Keep this page open until it says received.</span> : null}
      </div>
    </form>
  );
}
