import type { SubmissionRecord } from '../types';
import type { Language } from '../course';
import type { AnswerConversation } from '../voice/types';

export type QuestionType = 'process' | 'code';

/**
 * Why the voice tutor wrote an extra question during the conversation:
 * - gap: an idea the student missed or only reached after a hint, asked from another angle;
 * - inconsistency: something the student said that does not match the code or the recording;
 * - stretch: everything was solid, so a harder question (an edge case or another design).
 */
export type AdaptiveFocus = 'gap' | 'inconsistency' | 'stretch';

/** Code shown next to a question so the student can recall what they did. */
export interface QuestionExcerpt {
  label: string;
  code: string;
  /** File line number of the excerpt's first line, when it is a slice of a submitted file. */
  startLine?: number;
  /** The file lines the question is about (inclusive), highlighted among the context lines around them. */
  focus?: { start: number; end: number };
}

export interface CodeRef {
  file: string;
  startLine: number;
  endLine: number;
}

/** A question as stored. rationale and strongAnswerPoints are never shown to the student. */
export interface GeneratedQuestion {
  id: string;
  type: QuestionType;
  /** The decision moment a process question is about. */
  momentId: string | null;
  /** The lines a code question is about. */
  codeRef: CodeRef | null;
  concept: string;
  text: string;
  excerpts: QuestionExcerpt[];
  /** Why the generator asked this: shared with the evaluator. */
  rationale: string;
  /** What a strong answer would likely cover: a hypothesis for the evaluator, not an answer key. */
  strongAnswerPoints: string[];
  /**
   * Set only on a question the voice tutor wrote during the conversation, from
   * the student's earlier answers. The four planned questions never have it.
   */
  adaptive?: { focus: AdaptiveFocus; model: string; promptVersion: string };
}

/**
 * The questions for one submission, plus everything needed to understand or
 * redo how they were made. This file is the shared record between the
 * question generator and the answer evaluator.
 */
export interface QuestionSet {
  status: 'pending' | 'ready' | 'failed';
  promptVersion: string;
  provider: string;
  model: string;
  startedAt: number;
  finishedAt?: number;
  /** Shown to the instructor when generation failed. */
  error?: string;
  questions: GeneratedQuestion[];
  /** Instruction-like text found in the student's files, for the instructor to see. */
  injectionSignals: InjectionSignal[];
  /** Anything the generator wanted the instructor to know. */
  notesForInstructor: string | null;
  /** Every request and response, kept for research and for training a local model later. */
  log: GenerationAttempt[];
}

export interface GenerationAttempt {
  at: number;
  system: string;
  user: string;
  output: unknown;
  validationErrors: string[];
  usage?: { inputTokens: number; outputTokens: number };
  /** The model that wrote this attempt, when a fallback was used. */
  model?: string;
}

export interface InjectionSignal {
  file: string;
  line: number;
  text: string;
}

/** What the student's page receives: no rationale, no evaluator hints. */
export interface StudentQuestion {
  id: string;
  type: QuestionType;
  text: string;
  excerpts: QuestionExcerpt[];
}

export interface AnswerSet {
  submittedAt: number;
  /**
   * Each answer's text. In a voice check it is everything the student said
   * about that question, in order.
   */
  answers: { questionId: string; text: string }[];
  /** Written (the form) or voice (a conversation with the tutor). Written when absent. */
  mode?: 'written' | 'voice';
  /** Voice checks only: the whole conversation about each question, including the tutor's hints. */
  conversations?: AnswerConversation[];
  /**
   * Voice checks only: questions the tutor added during the conversation, after
   * the planned ones. Their answers are in `answers` like any other.
   */
  adaptiveQuestions?: GeneratedQuestion[];
}

export interface QuestionContext {
  record: SubmissionRecord;
  assignmentTitle: string;
  assignmentDescription: string[];
  /** Language the assignment is written in; C when not given. */
  language?: Language;
  /** Submitted code, by file name. */
  code: { name: string; content: string }[];
}
