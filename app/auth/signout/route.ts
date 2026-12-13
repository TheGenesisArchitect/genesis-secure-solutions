import { NextResponse, type NextRequest } from 'next/server';
import { db } from '@/lib/supabase/server';
import { supabaseConfigured } from '@/lib/supabase/env';

export async function POST(req: NextRequest) {
  if (supabaseConfigured()) await (await db()).auth.signOut();
  // Writers land back on the public Writer's Room landing page (operator 2026-12-13: not the join page); everyone else
  // on /signin. Only these fixed paths are honoured.
  const asked = (await req.formData().catch(() => null))?.get('to');
  const to = asked === '/writers' || asked === '/writers/join' ? '/writers' : '/signin';
  return NextResponse.redirect(new URL(to, req.url), { status: 303 });
}
