import { detectInjectionSignals } from './injection';
import { PROMPT_VERSION, buildPrompt } from './prompt';
import type { QuestionModel } from './model';
import { QuestionModelError } from './model';
import type { GeneratedQuestion, GenerationAttempt, QuestionContext, QuestionSet } from './types';
import { validateQuestions } from './validate';

/** One retry, with the problems spelled out, is enough for the rare invalid set. */
const MAX_ATTEMPTS = 2;

/**
 * Writes the four questions for a submission. Never throws: a failure comes
 * back as a QuestionSet with status "failed" and a reason for the instructor.
 */
export async function generateQuestions(
  context: QuestionContext,
  model: QuestionModel,
  now: () => number = Date.now
): Promise<QuestionSet> {
  const set: QuestionSet = {
    status: 'pending',
    promptVersion: PROMPT_VERSION,
    provider: model.provider,
    model: model.model,
    startedAt: now(),
    questions: [],
    injectionSignals: detectInjectionSignals(context.code),
    notesForInstructor: null,
    log: []
  };

  let problems: string[] = [];
  /** The last questions whose only problems were wording: used if no attempt does better. */
  let usable: { questions: GeneratedQuestion[]; notes: string | null } | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const prompt = buildPrompt(context, problems);
    const entry: GenerationAttempt = { at: now(), system: prompt.system, user: prompt.user, output: null, validationErrors: [] };
    set.log.push(entry);
    try {
      const result = await model.generate(prompt);
      entry.output = result.output;
      entry.usage = result.usage;
      if (result.model) {
        // A fallback model may have written this attempt (see FeatherlessQuestionModel).
        entry.model = result.model;
        set.model = result.model;
      }
      const checked = validateQuestions(result.output, context);
      entry.validationErrors = [...checked.problems, ...checked.styleProblems];
      if (checked.problems.length === 0 && checked.styleProblems.length === 0) {
        return {
          ...set,
          status: 'ready',
          finishedAt: now(),
          questions: checked.questions,
          notesForInstructor: result.output.notes_for_instructor
        };
      }
      // Wording problems alone are retried, then accepted: better questions
      // with a long quote than no questions at all.
      if (checked.problems.length === 0) usable = { questions: checked.questions, notes: result.output.notes_for_instructor };
      problems = [...checked.problems, ...checked.styleProblems];
    } catch (err) {
      const message = err instanceof QuestionModelError ? err.message : `Unexpected error: ${String(err)}`;
      entry.validationErrors = [message];
      return { ...set, status: 'failed', finishedAt: now(), error: message };
    }
  }
  if (usable) {
    return { ...set, status: 'ready', finishedAt: now(), questions: usable.questions, notesForInstructor: usable.notes };
  }
  return {
    ...set,
    status: 'failed',
    finishedAt: now(),
    error: `The questions did not meet the rules after ${MAX_ATTEMPTS} attempts: ${problems.join(' ')}`
  };
}
