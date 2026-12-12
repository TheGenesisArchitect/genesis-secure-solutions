// Writer's Room self-serve sign-up (pure, injectable; scripts/test-writers.mts drives it with fakes). The server
// actions in lib/writers-signup.ts wire the real Supabase admin client, the shared sign-in email and the throttle
// table. A writer gives only an email; we create a PASSWORDLESS auth user (no staff, membership or network row is
// ever written, so the person gains no surface but /writers) and send the same button + code email as /signin.
// The writer account itself is created only after the code (or button) proves the inbox: verifyCore / first visit.
import { normEmail, sendThrottle, validEmail, verifyThrottle, VERIFY_WINDOW_MS } from './writers-accounts.ts';

export type SignupDeps = {
  /** rows in the throttle table for this namespace since `sinceMs` */
  recent: (kind: 'wsignup' | 'wverify', email: string, ip: string, sinceMs: number) => Promise<{ lastMs: number; perEmail: number; perIp: number }>;
  record: (kind: 'wsignup' | 'wverify', email: string, ip: string) => Promise<void>;
  userIdByEmail: (email: string) => Promise<string | null>;
  /** passwordless: never sets a password, never touches staff / memberships / network_members */
  createUser: (email: string) => Promise<string | null>;
  sendCode: (email: string) => Promise<void>;
  verifyOtp: (email: string, code: string) => Promise<boolean>;
  ensureAccount: (email: string) => Promise<boolean>;
  now?: () => number;
};

export type SignUpResult = 'invalid' | 'wait' | 'slow' | 'sent';
export async function signUpCore(rawEmail: string, ip: string, d: SignupDeps): Promise<SignUpResult> {
  const email = normEmail(rawEmail);
  if (!validEmail(email)) return 'invalid';
  const now = (d.now ?? Date.now)();
  const t = sendThrottle({ ...(await d.recent('wsignup', email, ip, now - 3_600_000)), nowMs: now });
  if (t !== 'ok') return t;
  await d.record('wsignup', email, ip);
  const id = (await d.userIdByEmail(email)) ?? (await d.createUser(email));
  if (id) await d.sendCode(email);
  // Same answer whatever happened, so the page never reveals whether an address already exists.
  return 'sent';
}

export type VerifyResult = 'expired' | 'code' | 'slow' | 'ok';
export async function verifyCore(rawEmail: string, rawCode: string, ip: string, d: SignupDeps): Promise<VerifyResult> {
  const email = normEmail(rawEmail);
  if (!validEmail(email)) return 'expired';
  const code = rawCode.replace(/\D/g, '');
  const now = (d.now ?? Date.now)();
  const r = await d.recent('wverify', email, ip, now - VERIFY_WINDOW_MS);
  if (verifyThrottle(r) !== 'ok') return 'slow';
  if (code.length < 6 || code.length > 10) { await d.record('wverify', email, ip); return 'code'; }
  if (!(await d.verifyOtp(email, code))) { await d.record('wverify', email, ip); return 'code'; }
  await d.ensureAccount(email);
  return 'ok';
}
