import { backend } from '../../../lib/storage';

export const dynamic = 'force-dynamic';

/**
 * Called once a day by Vercel Cron (see vercel.json). Free Supabase projects
 * pause after a week without database activity, and a paused project takes the
 * whole hosted site down. One small read counts as activity.
 *
 * When CRON_SECRET is set, Vercel sends it as a bearer token and other callers
 * are refused. The reply says only whether the read worked.
 */
export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ ok: false }, { status: 401 });
  }
  try {
    await backend().getSetting('research-salt');
    return Response.json({ ok: true });
  } catch (error) {
    console.error('keepalive: database read failed', error);
    return Response.json({ ok: false }, { status: 503 });
  }
}
