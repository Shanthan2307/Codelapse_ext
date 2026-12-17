import { studentQuestion } from '../questions/answers';
import type { AnswerSet, GeneratedQuestion, QuestionSet } from '../questions/types';
import type { AnswerConversation, QuestionProgress, TutorMove, TutorRead, VoicePublic, VoiceSession, VoiceTurn } from './types';

/** Per question: how often the tutor may do each thing before the conversation moves on. */
export const LIMITS = {
  /** One question about a gap; after that the tutor moves on rather than pressing. */
  followUps: 1,
  hints: 2,
  clarifications: 2,
  /** Harder questions after a solid answer: none, a solid answer moves on (the extra question at the end can stretch). */
  probes: 0,
  /** After this many student turns on one question, the next question is asked whatever the tutor chose. */
  studentTurns: 4,
  /** Extra questions the tutor may write at the end, from the student's answers. */
  adaptiveQuestions: 1
} as const;

/** Longest student turn kept, in characters (about two minutes of speech). */
export const MAX_STUDENT_TURN_CHARS = 1500;

/** Stored as the answer when the student said nothing about a question. */
export const NO_ANSWER = '(No answer given.)';

/** Said instead of the model's line when a limit forces the conversation on. */
export const MOVE_ON_LINE = "Thanks for working through that with me. Let's go to the next one.";
/** A closing "let's move on" sentence, dropped after the last question. */
const NEXT_ONE = /\s*(let'?s|let us|we'?ll|now let'?s)\s+(go|move)\s+(on\s+)?to\s+the\s+next\s+(one|question)\s*[.!]?\s*$/i;

/** Error with the HTTP status that fits it, for the voice routes. */
export class VoiceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * A question as it is read aloud: backticks and other markdown removed, since
 * the code itself is on the student's screen. Underscores stay: they are part
 * of names such as count_vowels.
 */
export function spokenText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*#>]/g, '')
    .replace(/[   ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function emptyProgress(): QuestionProgress {
  return { followUps: 0, hints: 0, clarifications: 0, probes: 0, studentTurns: 0 };
}

/** Every question in this conversation, in the order asked: the planned ones, then the tutor's. */
export function sessionQuestions(set: QuestionSet, session: VoiceSession): GeneratedQuestion[] {
  return [...set.questions, ...(session.adaptiveQuestions ?? [])];
}

/**
 * What the student said about a question while another was being discussed:
 * student turns that the tutor's next read marked as also answering it.
 */
export function saidEarlier(session: VoiceSession, questionId: string): { duringQuestionId: string; text: string }[] {
  const found: { duringQuestionId: string; text: string }[] = [];
  session.turns.forEach((turn, i) => {
    const before = session.turns[i - 1];
    if (turn.role === 'tutor' && turn.read?.covers.includes(questionId) && before?.role === 'student' && before.questionId !== questionId) {
      found.push({ duringQuestionId: before.questionId, text: before.text });
    }
  });
  return found;
}

function askLine(set: QuestionSet, session: VoiceSession, index: number): string {
  const questions = sessionQuestions(set, session);
  const question = questions[index];
  if (index >= set.questions.length) {
    const lead = index === set.questions.length ? "One more question, based on what you've told me." : 'And one more.';
    return `${lead} ${spokenText(question.text)}`;
  }
  const covered = saidEarlier(session, question.id).length > 0 ? " You touched on this earlier, so just add anything you haven't said yet." : '';
  return `Question ${index + 1} of ${set.questions.length}.${covered} ${spokenText(question.text)}`;
}

/** Starts a conversation: a short welcome and the first question. */
export function startSession(set: QuestionSet, model: string, promptVersion: string, now: number): VoiceSession {
  if (set.status !== 'ready' || set.questions.length === 0) {
    throw new VoiceError('The questions are not ready yet.', 409);
  }
  const first = set.questions[0];
  const welcome =
    `Hi, thanks for doing this. I'll ask you ${set.questions.length} short questions about the code you wrote, one at a time, and maybe one more at the end. ` +
    "There's no rush, and thinking out loud is great. The code for each question is on your screen, and you can ask me to repeat or explain a question. " +
    "I won't give you the answers, but if you get stuck I'll give you a hint.";
  const session: VoiceSession = {
    status: 'active',
    promptVersion,
    provider: 'featherless',
    model,
    startedAt: now,
    questionIndex: 0,
    turns: [],
    progress: Object.fromEntries(set.questions.map((q) => [q.id, emptyProgress()])),
    adaptiveQuestions: [],
    log: [],
    adaptiveLog: [],
    transcriptions: []
  };
  return { ...session, turns: [{ role: 'tutor', questionId: first.id, text: `${welcome} ${askLine(set, session, 0)}`, at: now, kind: 'ask' }] };
}

export function currentQuestion(set: QuestionSet, session: VoiceSession): GeneratedQuestion {
  const questions = sessionQuestions(set, session);
  return questions[Math.min(session.questionIndex, questions.length - 1)];
}

/** True while the last question so far is being discussed (an adaptive one may still follow). */
export function onLastQuestion(set: QuestionSet, session: VoiceSession): boolean {
  return session.questionIndex >= sessionQuestions(set, session).length - 1;
}

/** Whether moving on now should first add an adaptive question. */
export function wantsAdaptiveQuestion(set: QuestionSet, session: VoiceSession): boolean {
  return onLastQuestion(set, session) && (session.adaptiveQuestions?.length ?? 0) < LIMITS.adaptiveQuestions;
}

/** The turns about one question, in order. */
export function turnsFor(session: VoiceSession, questionId: string): VoiceTurn[] {
  return session.turns.filter((t) => t.questionId === questionId);
}

/** Adds what the student said. Returns a new session; the input is not changed. */
export function addStudentTurn(
  set: QuestionSet,
  session: VoiceSession,
  text: string,
  input: 'voice' | 'typed',
  now: number
): VoiceSession {
  if (session.status !== 'active') {
    throw new VoiceError('This voice check has already ended.', 409);
  }
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_STUDENT_TURN_CHARS);
  if (!clean) {
    throw new VoiceError('Nothing was said.', 400);
  }
  const question = currentQuestion(set, session);
  const progress = { ...emptyProgress(), ...session.progress[question.id] };
  progress.studentTurns += 1;
  return {
    ...session,
    turns: [...session.turns, { role: 'student', questionId: question.id, text: clean, at: now, input }],
    progress: { ...session.progress, [question.id]: progress }
  };
}

/** A short turn that only says the student has nothing (more) to say. */
const GIVING_UP = /\b(that'?s all|that is all|that'?s it|nothing (more|else)|(do not|don'?t) know|no idea|no clue|not sure|can'?t (say|think of)|i give up)\b/i;

/** True when a student turn only says they have nothing (more) to say, such as "That's all I can say." */
export function isGivingUp(text: string): boolean {
  return GIVING_UP.test(text) && (text.match(/[A-Za-z0-9']+/g) ?? []).length <= 8;
}

/**
 * The move that will really happen: a move past its limit, or any move once
 * the student has had their turns on this question or has said twice that they
 * have nothing more, becomes "next" with a warm line (the model's line was
 * written to continue this question). Pressing a student who has given up
 * does not tell us more and only makes the check harder for them.
 */
export function effectiveReply(
  set: QuestionSet,
  session: VoiceSession,
  reply: { say: string; move: TutorMove; read?: TutorRead }
): { say: string; move: TutorMove } {
  const question = currentQuestion(set, session);
  const progress = { ...emptyProgress(), ...session.progress[question.id] };
  // A follow-up needs a gap to ask about: none after a solid answer, none without a named gap.
  const nothingToAsk = reply.move === 'follow_up' && !!reply.read && (reply.read.understanding === 'solid' || !reply.read.gap.trim());
  const overLimit =
    nothingToAsk ||
    (reply.move === 'follow_up' && progress.followUps >= LIMITS.followUps) ||
    (reply.move === 'hint' && progress.hints >= LIMITS.hints) ||
    (reply.move === 'clarify' && progress.clarifications >= LIMITS.clarifications) ||
    (reply.move === 'probe' && (progress.probes ?? 0) >= LIMITS.probes) ||
    progress.studentTurns >= LIMITS.studentTurns ||
    session.turns.filter((t) => t.role === 'student' && t.questionId === question.id && isGivingUp(t.text)).length >= 2;
  return reply.move !== 'next' && overLimit ? { say: MOVE_ON_LINE, move: 'next' } : reply;
}

/**
 * Keeps only the "covers" the tutor may claim: planned questions not yet
 * reached, and not already claimed (models tend to repeat a claim on every
 * later turn, which would attach unrelated turns to that question).
 */
function cleanRead(set: QuestionSet, session: VoiceSession, read: TutorRead | undefined): TutorRead | undefined {
  if (!read) return undefined;
  const later = new Set(set.questions.slice(session.questionIndex + 1).map((q) => q.id));
  const claimed = new Set(session.turns.flatMap((t) => t.read?.covers ?? []));
  return { ...read, covers: [...new Set(read.covers)].filter((id) => later.has(id) && !claimed.has(id)) };
}

/**
 * Applies the tutor's reply after a student turn. The server, not the model,
 * decides how the conversation moves: a move past its limit becomes "next",
 * and "next" reads out the following question word for word, or, after the
 * last one, the adaptive question if one is given, or ends the conversation.
 */
export function applyTutorReply(
  set: QuestionSet,
  session: VoiceSession,
  reply: { say: string; move: TutorMove; read?: TutorRead },
  now: number,
  adaptive: GeneratedQuestion | null = null
): VoiceSession {
  const question = currentQuestion(set, session);
  const progress = { ...emptyProgress(), ...session.progress[question.id] };
  const { say, move } = effectiveReply(set, session, reply);

  if (move === 'follow_up') progress.followUps += 1;
  if (move === 'hint') progress.hints += 1;
  if (move === 'clarify') progress.clarifications += 1;
  if (move === 'probe') progress.probes = (progress.probes ?? 0) + 1;

  const read = cleanRead(set, session, reply.read);
  const turn: VoiceTurn = { role: 'tutor', questionId: question.id, text: say, at: now, kind: move, ...(read ? { read } : {}) };
  let next: VoiceSession = { ...session, turns: [...session.turns, turn], progress: { ...session.progress, [question.id]: progress } };

  if (move === 'next') {
    if (adaptive && wantsAdaptiveQuestion(set, next)) {
      next = {
        ...next,
        adaptiveQuestions: [...(next.adaptiveQuestions ?? []), adaptive],
        progress: { ...next.progress, [adaptive.id]: emptyProgress() }
      };
    }
    const index = next.questionIndex + 1;
    if (index >= sessionQuestions(set, next).length) {
      // There is no next one: drop "Let's go to the next one." before the closing line.
      const last = next.turns[next.turns.length - 1];
      const trimmed = last.text.replace(NEXT_ONE, '').trim();
      if (trimmed && trimmed !== last.text) next = { ...next, turns: [...next.turns.slice(0, -1), { ...last, text: trimmed }] };
      next = closeSession(set, next, 'completed', now);
    } else {
      const asked = sessionQuestions(set, next)[index];
      next = { ...next, questionIndex: index };
      next = { ...next, turns: [...next.turns, { role: 'tutor', questionId: asked.id, text: askLine(set, next, index), at: now, kind: 'ask' }] };
    }
  }
  return next;
}

/** Ends the conversation with a closing line. */
export function closeSession(set: QuestionSet, session: VoiceSession, endedBy: 'completed' | 'student', now: number): VoiceSession {
  const question = currentQuestion(set, session);
  const text =
    endedBy === 'completed'
      ? "That's all my questions. Thanks for talking me through your work. Your answers are saved."
      : "Okay, we can stop here. Thanks for talking with me. Your answers are saved.";
  return {
    ...session,
    status: 'finished',
    endedBy,
    finishedAt: now,
    turns: [...session.turns, { role: 'tutor', questionId: question.id, text, at: now, kind: 'close' }]
  };
}

/**
 * The answers a finished conversation gives: for each question, anything said
 * about it earlier (marked) and then its own student turns, plus the full
 * conversation and any adaptive questions.
 */
export function answersFromSession(set: QuestionSet, session: VoiceSession, now: number): AnswerSet {
  const questions = sessionQuestions(set, session);
  const number = new Map(questions.map((q, i) => [q.id, i + 1]));
  const conversations: AnswerConversation[] = questions.map((q) => {
    const progress = { ...emptyProgress(), ...session.progress[q.id] };
    const earlier = saidEarlier(session, q.id);
    return {
      questionId: q.id,
      turns: turnsFor(session, q.id).map((t) => ({ role: t.role, text: t.text, ...(t.kind ? { kind: t.kind } : {}), ...(t.read ? { read: t.read } : {}) })),
      hints: progress.hints,
      followUps: progress.followUps,
      clarifications: progress.clarifications,
      probes: progress.probes ?? 0,
      ...(earlier.length > 0 ? { saidEarlier: earlier } : {})
    };
  });
  const adaptive = session.adaptiveQuestions ?? [];
  return {
    submittedAt: now,
    mode: 'voice',
    answers: questions.map((q) => {
      const earlier = saidEarlier(session, q.id).map((e) => `(Said during question ${number.get(e.duringQuestionId) ?? '?'}:) ${e.text}`);
      const own = turnsFor(session, q.id)
        .filter((t) => t.role === 'student')
        .map((t) => t.text);
      const said = [...earlier, ...own];
      return { questionId: q.id, text: said.length > 0 ? said.join('\n') : NO_ANSWER };
    }),
    conversations,
    ...(adaptive.length > 0 ? { adaptiveQuestions: adaptive } : {})
  };
}

/** What the student's page may see: no prompts, no counters, no tutor reads. */
export function publicView(session: VoiceSession): VoicePublic {
  return {
    status: session.status,
    questionIndex: session.questionIndex,
    extraQuestions: (session.adaptiveQuestions ?? []).map(studentQuestion),
    turns: session.turns.map((t) => ({
      role: t.role,
      questionId: t.questionId,
      text: t.text,
      ...(t.kind ? { kind: t.kind } : {}),
      ...(t.input ? { input: t.input } : {})
    }))
  };
}
