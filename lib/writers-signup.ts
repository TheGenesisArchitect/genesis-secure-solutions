'use server';
// Writer's Room self-serve sign-up / sign-in (/writers/join). Email only; the same "Continue" button + code email as
// /signin; throttled per address and per network on both the send and the code check (lib/writers-signup-core.ts,
// tested). The auth user is created WITHOUT a password and with no staff / membership / network row, so the person
// lands only on /writers (lib/writers.ts landingFor, via /writers/enter).
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from './supabase/server';
import { adminDb } from './supabase/admin';
import { emailConfigured, sendEmail, signInEmail } from './email';
import { clientIp, throttleRecent, throttleRecord } from './auth-throttle';
import { ensureAccount } from './writers-account-handlers';
import { accountDeps } from './writers-accounts-deps';
import { signUpCore, verifyCore, type SignupDeps } from './writers-signup-core';
import { JOIN_LANDING } from './writers-landing-core';

const COOKIE = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' };
// After sign-in: /writers/enter sends writers to their shelf and anyone with another home (staff, agencies) to it.
const NEXT = JOIN_LANDING;

async function origin() {
  const h = await headers();
  return `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('host')}`;
}

function realDeps(): SignupDeps {
  return {
    recent: throttleRecent,
    record: throttleRecord,
    userIdByEmail: async (email) => {
      const { data } = await adminDb().rpc('user_id_by_email', { p_email: email });
      return typeof data === 'string' ? data : null;
    },
    createUser: async (email) => {
      // Passwordless: no password field at all. email_confirm lets the one-time code / button sign them in; the
      // account is only usable by whoever can read that inbox.
      const { data, error } = await adminDb().auth.admin.createUser({ email, email_confirm: true });
      if (error) console.warn('[writers] sign-up could not create the user');
      return data?.user?.id ?? null;
    },
    sendCode: async (email) => {
      const o = await origin();
      if (emailConfigured()) {
        const { data } = await adminDb().auth.admin.generateLink({ type: 'magiclink', email });
        const p = data?.properties;
        if (p?.hashed_token && p.email_otp) {
          const link = `${o}/auth/continue?t=${encodeURIComponent(p.hashed_token)}&next=${encodeURIComponent(NEXT)}`;
          const sent = await sendEmail(signInEmail(email, link, p.email_otp, o));
          if (sent.ok) return;
        }
      }
      // No Resend key here (or it failed): Supabase's own sign-in email, so nobody is left without a way in.
      const supabase = await db();
      await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: `${o}/auth/confirm?next=${encodeURIComponent(NEXT)}` } });
    },
    verifyOtp: async (email, code) => {
      const supabase = await db();
      const { error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' });
      return !error;
    },
    ensureAccount: async (email) => !!(await ensureAccount(email, accountDeps).catch(() => null)),
  };
}

export async function writerSignUp(f: FormData) {
  const email = String(f.get('email') ?? '').trim().toLowerCase();
  const r = await signUpCore(email, await clientIp(), realDeps());
  if (r === 'invalid') redirect('/writers/join?e=invalid');
  const jar = await cookies();
  jar.set('gv_email', email, { ...COOKIE, maxAge: 60 * 60 * 24 * 365 });
  jar.set('gv_pending', email, { ...COOKIE, maxAge: 60 * 60 });
  redirect(`/writers/join?step=code&e=${r}`);
}

export async function writerVerify(f: FormData) {
  const jar = await cookies();
  const email = jar.get('gv_pending')?.value ?? '';
  const r = await verifyCore(email, String(f.get('code') ?? ''), await clientIp(), realDeps());
  if (r === 'expired') redirect('/writers/join?e=expired');
  if (r !== 'ok') redirect(`/writers/join?step=code&e=${r}`);
  jar.delete('gv_pending');
  redirect(NEXT);
}
