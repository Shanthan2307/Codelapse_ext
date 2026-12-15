import { findAssignment, LANGUAGE_LABELS } from '../course';
import { markEvaluationPending } from '../evaluation/run';
import type { QuestionSet } from '../questions/types';
import { backend } from '../storage';
import { SAFE_ID } from '../storage/types';
import { getAnswers, getQuestionSet, getSubmission, readAllSubmittedCode, saveAnswers } from '../store';
import type { Backend } from '../storage';
import type { SubmissionRecord } from '../types';
import type { GeneratedQuestion } from '../questions/types';
import { ADAPTIVE_PROMPT_VERSION, buildAdaptivePrompt, buildTutorPrompt, TUTOR_PROMPT_VERSION, type TutorContext } from './prompt';
import {
  addStudentTurn,
  answersFromSession,
  applyTutorReply,
  closeSession,
  currentQuestion,
  effectiveReply,
  LIMITS,
  sessionQuestions,
  startSession,
  turnsFor,
  VoiceError,
  wantsAdaptiveQuestion
} from './session';
import { FeatherlessTutorModel, tutorModelName, type TutorModel } from './tutor';
import type { QuestionProgress, TranscriptionRecord, TutorAttempt, TutorMove, TutorRead, VoiceSession, VoiceTurn } from './types';
import { checkAdaptiveQuestion, checkTutorReply, fallbackReply } from './validate';

const MAX_ATTEMPTS = 2;
/** Sessions are written with a version check, so two quick requests cannot both apply. */
const BUSY = 'The tutor is still answering your last turn. Wait a moment and try again.';

export async function getVoiceSession(id: string): Promise<{ session: VoiceSession; version: string } | null> {
  if (!SAFE_ID.test(id)) return null;
  const doc = await backend().getDoc<VoiceSession>(id, 'voice');
  return doc ? { session: doc.data, version: doc.version } : null;
}

interface Loaded {
  record: SubmissionRecord;
  set: QuestionSet;
  code: { name: string; content: string }[];
}

/**
 * The submission, its ready questions and its code do not change during a
 * voice check, so a warm server instance keeps them for a few minutes: each
 * turn then needs only the conversation and the answers from storage. The
 * entry is tied to the storage in use, so tests with fresh storage never see
 * another test's data.
 */
const FIXED_CACHE_MS = 15 * 60_000;
const FIXED_CACHE_SIZE = 100;
const fixedCache = new Map<string, { at: number; store: Backend; data: Loaded }>();

async function fixedData(id: string): Promise<{ record: SubmissionRecord | null; set: QuestionSet | null; code: Loaded['code'] }> {
  const store = backend();
  const hit = fixedCache.get(id);
  if (hit && hit.store === store && Date.now() - hit.at < FIXED_CACHE_MS) return hit.data;
  const [record, set] = await Promise.all([getSubmission(id), getQuestionSet(id)]);
  const code = record ? await readAllSubmittedCode(record) : [];
  if (record && set?.status === 'ready') {
    if (fixedCache.size >= FIXED_CACHE_SIZE) fixedCache.delete(fixedCache.keys().next().value as string);
    fixedCache.set(id, { at: Date.now(), store, data: { record, set, code } });
  }
  return { record, set, code };
}

/** The submission, its questions and code, if a voice check may run now. */
async function load(id: string, now: number): Promise<Loaded> {
  const [{ record, set, code }, answers] = await Promise.all([fixedData(id), getAnswers(id)]);
  if (!record) throw new VoiceError('Submission not found.', 404);
  if (!set || set.status !== 'ready') throw new VoiceError('The questions are not ready yet.', 409);
  if (answers) throw new VoiceError('Your answers were already submitted.', 409);
  if (now > record.questionsCloseAt) {
    throw new VoiceError('The time to answer has ended: answers closed one hour after you submitted.', 410);
  }
  return { record, set, code };
}

async function save(id: string, session: VoiceSession, version: string | null): Promise<void> {
  if (!(await backend().updateDocIfVersion(id, 'voice', session, version))) {
    throw new VoiceError(BUSY, 409);
  }
}

/**
 * Saves a finished conversation as the student's answers, like the written
 * form. The caller then starts the review (runEvaluation) after replying.
 */
async function submitAnswers(id: string, set: QuestionSet, session: VoiceSession, now: number): Promise<void> {
  if (!(await saveAnswers(id, answersFromSession(set, session, now)))) {
    throw new VoiceError('Your answers were already submitted.', 409);
  }
  await markEvaluationPending(id);
}

/** Starts the conversation, or returns the one already running (after a page refresh). */
export async function startVoice(id: string, now = Date.now()): Promise<VoiceSession> {
  const [{ set }, existing] = await Promise.all([load(id, now), getVoiceSession(id)]);
  if (existing) return existing.session;
  const session = startSession(set, tutorModelName(), TUTOR_PROMPT_VERSION, now);
  await save(id, session, null);
  return session;
}

/**
 * Handles one thing the student said: adds it, asks the tutor for a reply,
 * checks the reply, and moves the conversation on. When the last question is
 * done, the answers are saved; the caller then starts their review.
 */
export async function studentTurn(
  id: string,
  text: string,
  input: 'voice' | 'typed',
  transcription: Omit<TranscriptionRecord, 'questionId'> | null,
  model: TutorModel = new FeatherlessTutorModel(),
  now = Date.now(),
  /** Called with the conversation as soon as the reply is settled, before it is saved: the caller can start the tutor's voice meanwhile. */
  onReady?: (session: VoiceSession) => void
): Promise<VoiceSession> {
  const [{ record, set, code }, stored] = await Promise.all([load(id, now), getVoiceSession(id)]);
  if (!stored || stored.session.status !== 'active') throw new VoiceError('Start the voice check first.', 409);

  let session = addStudentTurn(set, stored.session, text, input, now);
  const question = currentQuestion(set, session);
  if (transcription) {
    session = { ...session, transcriptions: [...session.transcriptions, { ...transcription, questionId: question.id }] };
  }

  const assignment = findAssignment(record.assignmentId);
  const base = { assignmentTitle: assignment?.title ?? record.assignmentId, language: assignment?.language, code, moments: record.moments };
  const context = tutorContext(set, session, base);
  const log: TutorAttempt[] = [];
  let reply: { say: string; move: TutorMove; read?: TutorRead } | null = null;
  let problems: string[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && !reply; attempt++) {
    const prompt = buildTutorPrompt(context, problems);
    const entry: TutorAttempt = { at: Date.now(), questionId: question.id, system: prompt.system, user: prompt.user, output: null, validationErrors: [], ms: 0 };
    log.push(entry);
    const started = Date.now();
    try {
      const result = await model.reply(prompt);
      entry.ms = Date.now() - started;
      entry.output = result.output;
      entry.usage = result.usage;
      const checked = checkTutorReply(result.output, question);
      entry.validationErrors = checked.problems;
      if (checked.problems.length === 0) reply = { say: checked.say, move: checked.move, read: checked.read };
      problems = checked.problems;
    } catch (err) {
      entry.ms = Date.now() - started;
      entry.validationErrors = [`Request failed: ${err instanceof Error ? err.message : String(err)}`];
      problems = [];
    }
  }
  if (!reply) {
    reply = fallbackReply((session.progress[question.id]?.followUps ?? 0) < LIMITS.followUps);
    log[log.length - 1].fallback = true;
  }

  // Moving past the last question: write one more, from how the student answered.
  let adaptive: GeneratedQuestion | null = null;
  let adaptiveLog: TutorAttempt[] = [];
  if (effectiveReply(set, session, reply).move === 'next' && wantsAdaptiveQuestion(set, session)) {
    const tutorTurn: VoiceTurn = { role: 'tutor', questionId: question.id, text: reply.say, at: Date.now(), kind: 'next', ...(reply.read ? { read: reply.read } : {}) };
    ({ question: adaptive, log: adaptiveLog } = await writeAdaptiveQuestion(set, { ...session, turns: [...session.turns, tutorTurn] }, base, record.recording.recordedMs, model));
  }

  session = applyTutorReply(
    set,
    { ...session, log: [...session.log, ...log], adaptiveLog: [...(session.adaptiveLog ?? []), ...adaptiveLog] },
    reply,
    Date.now(),
    adaptive
  );
  onReady?.(session);
  await save(id, session, stored.version);
  if (session.status === 'finished') {
    await submitAnswers(id, set, session, Date.now());
  }
  return session;
}

type BaseContext = Pick<TutorContext, 'assignmentTitle' | 'language' | 'code' | 'moments'>;

function progressOf(session: VoiceSession, questionId: string): QuestionProgress {
  const stored: Partial<QuestionProgress> = session.progress[questionId] ?? {};
  return { followUps: 0, hints: 0, clarifications: 0, probes: 0, studentTurns: 0, ...stored };
}

function lastRead(turns: VoiceTurn[]): TutorRead | undefined {
  return [...turns].reverse().find((t) => t.read)?.read;
}

/**
 * What the tutor sees for the current question: the conversation about it,
 * a short account of the questions already discussed (what the student said
 * and how it read them), and the planned questions still to come.
 */
export function tutorContext(set: QuestionSet, session: VoiceSession, base: BaseContext): TutorContext {
  const questions = sessionQuestions(set, session);
  const index = Math.min(session.questionIndex, questions.length - 1);
  const question = questions[index];
  return {
    ...base,
    question,
    questionNumber: index + 1,
    questionCount: set.questions.length,
    turns: turnsFor(session, question.id),
    progress: progressOf(session, question.id),
    earlier: questions.slice(0, index).map((q, i) => {
      const turns = turnsFor(session, q.id);
      return {
        number: i + 1,
        text: q.text,
        studentSaid: turns.filter((t) => t.role === 'student').map((t) => t.text),
        read: lastRead(turns),
        hints: progressOf(session, q.id).hints
      };
    }),
    later: set.questions.slice(index + 1).map((q, k) => ({ id: q.id, number: index + 2 + k, text: q.text }))
  };
}

/**
 * Asks the tutor model for the extra question, checks it like the planned
 * questions, and tries once more with the problems listed. Returns null (and
 * the conversation simply ends) if no usable question comes back.
 */
async function writeAdaptiveQuestion(
  set: QuestionSet,
  session: VoiceSession,
  base: BaseContext,
  recordedMs: number,
  model: TutorModel
): Promise<{ question: GeneratedQuestion | null; log: TutorAttempt[] }> {
  const asked = sessionQuestions(set, session);
  const id = `a${(session.adaptiveQuestions?.length ?? 0) + 1}`;
  const discussed = asked.map((q, i) => ({ question: q, number: i + 1, turns: turnsFor(session, q.id), hints: progressOf(session, q.id).hints }));
  const log: TutorAttempt[] = [];
  let problems: string[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const prompt = buildAdaptivePrompt({ ...base, discussed }, problems);
    const entry: TutorAttempt = { at: Date.now(), questionId: id, system: prompt.system, user: prompt.user, output: null, validationErrors: [], ms: 0 };
    log.push(entry);
    const started = Date.now();
    try {
      const result = await model.adaptiveQuestion(prompt);
      entry.ms = Date.now() - started;
      entry.output = result.output;
      entry.usage = result.usage;
      const checked = checkAdaptiveQuestion(result.output, {
        id,
        code: base.code,
        moments: base.moments,
        recordedMs,
        asked,
        model: model.model,
        promptVersion: ADAPTIVE_PROMPT_VERSION
      });
      entry.validationErrors = checked.problems;
      if (checked.question) return { question: checked.question, log };
      problems = checked.problems;
    } catch (err) {
      entry.ms = Date.now() - started;
      entry.validationErrors = [`Request failed: ${err instanceof Error ? err.message : String(err)}`];
      problems = [];
    }
  }
  log[log.length - 1].fallback = true;
  return { question: null, log };
}

/** The student ends the conversation early; what they said so far is saved as their answers. */
export async function finishVoice(id: string, now = Date.now()): Promise<VoiceSession> {
  const { set } = await load(id, now);
  const stored = await getVoiceSession(id);
  if (!stored) throw new VoiceError('Start the voice check first.', 409);
  if (stored.session.status === 'finished') return stored.session;
  const session = closeSession(set, stored.session, 'student', now);
  await save(id, session, stored.version);
  await submitAnswers(id, set, session, now);
  return session;
}

/** The code the recogniser should know, and the language name, for a submission. */
export async function speechContext(id: string): Promise<{ code: { content: string }[]; language: string }> {
  const { record, code } = await fixedData(id);
  if (!record) throw new VoiceError('Submission not found.', 404);
  const assignment = findAssignment(record.assignmentId);
  return { code, language: LANGUAGE_LABELS[assignment?.language ?? 'c'] };
}

export { TUTOR_PROMPT_VERSION };
