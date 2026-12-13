import { NextResponse, type NextRequest } from 'next/server';
import { db } from '@/lib/supabase/server';
import { supabaseConfigured } from '@/lib/supabase/env';

export async function POST(req: NextRequest) {
  if (supabaseConfigured()) await (await db()).auth.signOut();
  // Writers land back on the Writer's Room front door; everyone else on /signin. Only this fixed path is honoured.
  const to = (await req.formData().catch(() => null))?.get('to') === '/writers/join' ? '/writers/join' : '/signin';
  return NextResponse.redirect(new URL(to, req.url), { status: 303 });
}
