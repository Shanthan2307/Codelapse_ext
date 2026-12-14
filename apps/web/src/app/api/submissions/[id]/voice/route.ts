import { NextResponse } from 'next/server';
import { getVoiceSession, startVoice } from '@/lib/voice/run';
import { voiceErrorResponse } from '@/lib/voice/http';
import { publicView } from '@/lib/voice/session';
import { speakLatest, voiceAvailable } from '@/lib/voice/speech';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

/** Whether a voice check can run, and the conversation so far. */
export async function GET(_request: Request, { params }: Params): Promise<NextResponse> {
  const { id } = await params;
  const stored = await getVoiceSession(id);
  return NextResponse.json({ available: voiceAvailable(), session: stored ? publicView(stored.session) : null });
}

/** Starts the voice check (or returns the one already running). */
export async function POST(_request: Request, { params }: Params): Promise<NextResponse> {
  const { id } = await params;
  if (!voiceAvailable()) {
    return NextResponse.json({ error: 'The voice check is not available. Answer in writing instead.' }, { status: 503 });
  }
  try {
    const session = await startVoice(id);
    // The welcome and first question as speech, so the page can start talking at once.
    const audio = session.status === 'active' ? await speakLatest(session.turns) : null;
    return NextResponse.json({ session: publicView(session), ...(audio ? { audio } : {}) });
  } catch (err) {
    return voiceErrorResponse(err, 'Starting the voice check');
  }
}
