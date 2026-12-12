// Throttle rows for sign-in style actions, kept in the existing signin_requests table (no migration): each kind hashes
// into its own namespace ('wsignup|', 'wverify|', 'verify|'), so they never mix with /signin's own send counts.
import 'server-only';
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import { adminDb } from './supabase/admin';

const hash = (s: string) => createHash('sha256').update(`genovus-signin|${s}`).digest('hex').slice(0, 32);

export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

export async function throttleRecent(kind: string, email: string, ip: string, sinceMs: number): Promise<{ lastMs: number; perEmail: number; perIp: number }> {
  const admin = adminDb();
  const since = new Date(sinceMs).toISOString();
  const [{ data: recent }, { count }] = await Promise.all([
    admin.from('signin_requests').select('at').eq('email_hash', hash(`${kind}|${email}`)).gte('at', since).order('at', { ascending: false }),
    admin.from('signin_requests').select('id', { count: 'exact', head: true }).eq('ip_hash', hash(`${kind}|${ip}`)).gte('at', since),
  ]);
  return { lastMs: recent?.[0] ? Date.parse(recent[0].at) : 0, perEmail: recent?.length ?? 0, perIp: count ?? 0 };
}

export async function throttleRecord(kind: string, email: string, ip: string): Promise<void> {
  await adminDb().from('signin_requests').insert({ email_hash: hash(`${kind}|${email}`), ip_hash: hash(`${kind}|${ip}`) });
}
