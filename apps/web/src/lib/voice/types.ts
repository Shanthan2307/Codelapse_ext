import type { GeneratedQuestion, StudentQuestion } from '../questions/types';

/**
 * The voice check: instead of typing four answers, the student talks with an
 * AI tutor that asks the same four questions one at a time, can rephrase a
 * question, ask the student to say more, go deeper, or give a small hint, and
 * never gives the answer. It adapts to the answers: each one is read privately,
 * and one extra question at the end is written from what the student said.
 * The conversation is stored as text; audio is never kept.
 */

/** What the tutor chose to do with its reply. */
export type TutorMove = 'follow_up' | 'probe' | 'clarify' | 'hint' | 'next';

/** How much the student's latest answer showed, in the tutor's private judgement. */
export type Understanding = 'solid' | 'partial' | 'unclear' | 'none';

/**
 * The tutor's private read of the student's latest answer, which steers what it
 * asks next. Never spoken, never sent to the student's browser, and not shown to
 * the answer reviewer (so the review stays independent); the instructor sees it.
 */
export interface TutorRead {
  understanding: Understanding;
  /** What is missing or doubtful, in a few words; empty when nothing is. */
  gap: string;
  /** Ids of later questions the student has already answered in passing. */
  covers: string[];
}

/** Why a tutor turn exists: a tutor move, the system asking a question, or the closing line. */
export type TurnKind = TutorMove | 'ask' | 'close';

export interface VoiceTurn {
  role: 'tutor' | 'student';
  /** The question this turn belongs to. */
  questionId: string;
  text: string;
  at: number;
  /** Tutor turns only. */
  kind?: TurnKind;
  /** Student turns only: spoken (and transcribed) or typed. */
  input?: 'voice' | 'typed';
  /** Tutor replies from the model only: its read of the student turn before it. */
  read?: TutorRead;
}

export interface QuestionProgress {
  followUps: number;
  /** Harder questions asked after a solid answer. Absent in conversations from before adaptive questioning. */
  probes?: number;
  hints: number;
  clarifications: number;
  studentTurns: number;
}

/** One request to the tutor model, kept for research like every other AI call on the site. */
export interface TutorAttempt {
  at: number;
  questionId: string;
  system: string;
  user: string;
  output: unknown;
  validationErrors: string[];
  /** How long the model took, in milliseconds. */
  ms: number;
  usage?: { inputTokens: number; outputTokens: number };
  /** True when every attempt failed and a fixed reply was used instead. */
  fallback?: boolean;
}

/** One speech-to-text request: what was heard is in the student turn; this records how. */
export interface TranscriptionRecord {
  at: number;
  questionId: string;
  model: string;
  ms: number;
  audioBytes: number;
  /** Empty when nothing was recognised and the student was asked to repeat. */
  chars: number;
  /** The turn had stopped mid-sentence and this recording finished it; chars counts the whole turn. */
  continued?: boolean;
}

export interface VoiceSession {
  status: 'active' | 'finished';
  promptVersion: string;
  provider: 'featherless';
  model: string;
  startedAt: number;
  finishedAt?: number;
  /** How the conversation ended. */
  endedBy?: 'completed' | 'student';
  /** Index of the question being discussed: the planned questions, then the adaptive ones. */
  questionIndex: number;
  /** Questions the tutor wrote during the conversation, asked after the planned ones. */
  adaptiveQuestions?: GeneratedQuestion[];
  /** Requests for adaptive questions, kept like every other AI call. */
  adaptiveLog?: TutorAttempt[];
  turns: VoiceTurn[];
  progress: Record<string, QuestionProgress>;
  log: TutorAttempt[];
  transcriptions: TranscriptionRecord[];
}

/** What the student's browser receives: no prompts, no model log. */
export interface VoicePublic {
  status: VoiceSession['status'];
  questionIndex: number;
  /** The tutor's extra questions as the student may see them (the planned ones come from the page). */
  extraQuestions: StudentQuestion[];
  turns: { role: VoiceTurn['role']; questionId: string; text: string; kind?: TurnKind; input?: VoiceTurn['input'] }[];
}

/** The conversation about one question, kept with the answers for the reviewer and the instructor. */
export interface AnswerConversation {
  questionId: string;
  turns: { role: VoiceTurn['role']; text: string; kind?: TurnKind; read?: TutorRead }[];
  hints: number;
  followUps: number;
  clarifications: number;
  probes?: number;
  /**
   * What the student said about this question while another one was being
   * discussed (the tutor noticed it answered this one too). Included in the answer.
   */
  saidEarlier?: { duringQuestionId: string; text: string }[];
}
