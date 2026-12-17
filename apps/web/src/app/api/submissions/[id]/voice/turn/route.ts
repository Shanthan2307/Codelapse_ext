import { NextResponse, after } from 'next/server';
import { runEvaluation } from '@/lib/evaluation/run';
import { speechContext, studentTurn } from '@/lib/voice/run';
import { MAX_STUDENT_TURN_CHARS, publicView, VoiceError } from '@/lib/voice/session';
import { audioExtension, isLikelyNoise, joinTurn, looksUnfinished, MAX_AUDIO_BYTES, speakLatest, sttConfig, transcribe, vocabularyPrompt } from '@/lib/voice/speech';
import { voiceErrorResponse } from '@/lib/voice/http';

export const runtime = 'nodejs';
// Transcription plus up to two tutor requests; normally a few seconds.
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

/**
 * One thing the student said: either a recording (multipart field "audio"),
 * which is transcribed and never stored, or typed text (JSON { text }).
 * A recording that stops mid-sentence gets { heard, waiting: true } and no
 * reply: the page keeps listening and sends the rest with field "before" set
 * to what was heard, or, if the student says nothing more, sends JSON
 * { text: what was heard, spoken: true }.
 * Replies with what was heard, the conversation so far and, when the voice is
 * available, the tutor's reply as speech (made while the conversation is
 * saved, so the page can play it at once). Server-Timing gives each step's time.
 */
export async function POST(request: Request, { params }: Params): Promise<NextResponse> {
  const { id } = await params;
  const started = Date.now();
  const timing: string[] = [];
  const mark = (name: string, since: number) => timing.push(`${name};dur=${Date.now() - since}`);
  try {
    // The code is needed to help the recogniser; start fetching it while the upload is read.
    const context = speechContext(id);
    context.catch(() => undefined);
    let text: string;
    let input: 'voice' | 'typed';
    let transcription = null;

    if ((request.headers.get('content-type') ?? '').startsWith('multipart/form-data')) {
      const form = await request.formData();
      const audio = form.get('audio');
      const beforeField = form.get('before');
      const before = typeof beforeField === 'string' ? beforeField.trim().slice(0, MAX_STUDENT_TURN_CHARS) : '';
      if (!(audio instanceof Blob) || audio.size === 0) throw new VoiceError('No recording was received.', 400);
      if (audio.size > MAX_AUDIO_BYTES) throw new VoiceError('That recording is too long. Try a shorter answer.', 413);
      if (!audioExtension(audio.type)) throw new VoiceError(`This browser recorded audio as ${audio.type || 'an unknown type'}, which can't be read. Type your answer instead.`, 415);
      const config = sttConfig();
      if (!config) throw new VoiceError('Speech recognition is not set up. Type your answer instead.', 503);
      const { code, language } = await context;
      let heard;
      const sttStarted = Date.now();
      try {
        heard = await transcribe(config, new Uint8Array(await audio.arrayBuffer()), audio.type, vocabularyPrompt(code, language));
      } catch (err) {
        console.error('Transcription failed:', err);
        throw new VoiceError("Your answer couldn't be turned into text. Try again, or type it instead.", 502);
      }
      mark('stt', sttStarted);
      const noise = isLikelyNoise(heard.text);
      if (noise && !before) {
        return NextResponse.json({ heard: '', retry: true });
      }
      text = noise ? before : before ? joinTurn(before, heard.text) : heard.text;
      text = text.slice(0, MAX_STUDENT_TURN_CHARS);
      input = 'voice';
      transcription = { at: Date.now(), model: config.model, ms: heard.ms, audioBytes: audio.size, chars: text.length, ...(before ? { continued: true } : {}) };
      if (!before && looksUnfinished(text)) {
        mark('total', started);
        return NextResponse.json({ heard: text, waiting: true }, { headers: { 'Server-Timing': timing.join(', ') } });
      }
    } else {
      const body = (await request.json().catch(() => ({}))) as { text?: unknown; spoken?: unknown };
      text = typeof body.text === 'string' ? body.text.slice(0, MAX_STUDENT_TURN_CHARS) : '';
      // The first part of a spoken turn the student did not continue (see above).
      input = body.spoken === true ? 'voice' : 'typed';
      if (!text.trim()) throw new VoiceError('Type something first.', 400);
    }

    let speech: ReturnType<typeof speakLatest> | null = null;
    const turnStarted = Date.now();
    const session = await studentTurn(id, text, input, transcription, undefined, undefined, (ready) => {
      speech = speakLatest(ready.turns);
    });
    mark('turn', turnStarted);
    if (session.status === 'finished') {
      after(() => runEvaluation(id));
    }
    const speechStarted = Date.now();
    const audio = speech ? await speech : null;
    mark('tts-wait', speechStarted);
    mark('total', started);
    return NextResponse.json(
      { heard: text, session: publicView(session), ...(audio ? { audio } : {}) },
      { headers: { 'Server-Timing': timing.join(', ') } }
    );
  } catch (err) {
    return voiceErrorResponse(err, 'A voice turn');
  }
}
