import OpenAI from 'openai';
import { z } from 'zod';
import { FEATHERLESS_BASE_URL, parseWithFeatherless } from '../ai/featherless';

/**
 * The tutor must answer while the student waits, so each request gets a short
 * timeout and no automatic retry; a failed reply falls back to a fixed line.
 */
/** Asks DeepSeek's chat template to answer directly, without a reasoning section. */
const NO_THINKING = { chat_template_kwargs: { thinking: false } };

export const TUTOR_TIMEOUT_MS = 25_000;

/**
 * Chosen in testing (November 2026) on Featherless: replies in about one
 * second, kept to the rules when asked for the answer or for code, refused
 * personal questions, and rephrased questions clearly. A different model from
 * the answer reviewer (gpt-oss-120b), so no model judges its own conversation.
 * CODELAPSE_VOICE_MODEL overrides it.
 */
export const DEFAULT_TUTOR_MODEL = 'deepseek-ai/DeepSeek-V4.1-Flash';

export function tutorModelName(): string {
  return process.env.CODELAPSE_VOICE_MODEL || DEFAULT_TUTOR_MODEL;
}

export const tutorReplySchema = z.object({
  understanding: z.enum(['solid', 'partial', 'unclear', 'none']),
  gap: z.string(),
  covers: z.array(z.string()),
  say: z.string(),
  move: z.enum(['probe', 'follow_up', 'clarify', 'hint', 'next'])
});

export const adaptiveQuestionSchema = z.object({
  focus: z.enum(['inconsistency', 'gap', 'stretch']),
  type: z.enum(['process', 'code']),
  moment_id: z.string().nullable(),
  code_ref: z.object({ file: z.string(), start_line: z.number(), end_line: z.number() }).nullable(),
  concept: z.string(),
  question: z.string(),
  rationale: z.string(),
  strong_answer_points: z.array(z.string())
});

type Usage = { inputTokens: number; outputTokens: number };

export interface TutorModel {
  readonly provider: 'featherless';
  readonly model: string;
  /** The reply to the student's latest turn, with the tutor's read of it. */
  reply(prompt: { system: string; user: string }): Promise<{ output: z.infer<typeof tutorReplySchema>; usage?: Usage }>;
  /** The one extra question written from the student's answers. */
  adaptiveQuestion(prompt: { system: string; user: string }): Promise<{ output: z.infer<typeof adaptiveQuestionSchema>; usage?: Usage }>;
}

export class TutorModelError extends Error {}

export class FeatherlessTutorModel implements TutorModel {
  readonly provider = 'featherless' as const;
  readonly model: string;
  private readonly client: OpenAI;

  constructor(model = tutorModelName()) {
    if (!process.env.FEATHERLESS_API_KEY) {
      throw new TutorModelError('FEATHERLESS_API_KEY is not set.');
    }
    this.model = model;
    this.client = new OpenAI({
      baseURL: FEATHERLESS_BASE_URL,
      apiKey: process.env.FEATHERLESS_API_KEY,
      timeout: TUTOR_TIMEOUT_MS,
      maxRetries: 0
    });
  }

  reply(prompt: { system: string; user: string }) {
    // Thinking off: the reply's own "gap" field is where the model works things out,
    // and with it the tutor judged students as accurately as with thinking, in half
    // the time (a reply is about 60 tokens). The cap is generous so that, should the
    // provider turn thinking back on, replies are slower but never cut off.
    return parseWithFeatherless(this.client, this.model, tutorReplySchema, 'tutor_reply', prompt, (m) => new TutorModelError(m), {
      maxTokens: 3000,
      extraBody: NO_THINKING,
      // The student is waiting: one quick retry if Featherless is busy.
      busyWaitsMs: [300]
    });
  }

  adaptiveQuestion(prompt: { system: string; user: string }) {
    // Written once per check, so it may think: room for that, and for the question.
    return parseWithFeatherless(this.client, this.model, adaptiveQuestionSchema, 'adaptive_question', prompt, (m) => new TutorModelError(m), { maxTokens: 8000, busyWaitsMs: [500, 1000] });
  }
}
