import type { Moment } from '@codelapse/core';
import { citedLinesProblems, codeExcerpt, groundingProblems, momentExcerpts, wordingProblems } from '../questions/validate';
import type { AdaptiveFocus, GeneratedQuestion, QuestionExcerpt } from '../questions/types';
import { MAX_ADAPTIVE_WORDS, MAX_SAY_WORDS } from './prompt';
import { spokenText } from './session';
import type { TutorMove, TutorRead, Understanding } from './types';

const MOVES: readonly TutorMove[] = ['probe', 'follow_up', 'clarify', 'hint', 'next'];
const UNDERSTANDING: readonly Understanding[] = ['solid', 'partial', 'unclear', 'none'];
const FOCUSES: readonly AdaptiveFocus[] = ['inconsistency', 'gap', 'stretch'];

/** Characters that only appear in a reply when it contains code. */
const CODE_CHARS = /[;{}]|```|==|!=|\+\+|--|->|<=|>=/;

/** Phrases that ask for personal information. */
const PERSONAL = /\b(your (full |real |last )?name|student (id|number)|e-?mail|phone|home address|where (do|are) you (live|from)|how old are you|your age)\b/i;

/**
 * Verdicts: words that tell the student whether their answer was right or
 * wrong, which the tutor must not do. Encouragement about effort ("Thanks for
 * talking that through", "Nice, step by step") is welcome; a one-word opener
 * such as "Good." or "Exactly!" on its own reads as a verdict.
 */
const VERDICT_OPENER = /^\s*(good|great|nice|right|correct|exactly|perfect|excellent|awesome|yes|yep|absolutely|precisely)\s*[.!,;:]\s*/i;
const VERDICT_PHRASE =
  /\b(?:(?:that'?s|that is|that was|you'?re|you are|you were|your answer is|your answer was|this is)\s+(?:exactly\s+|absolutely\s+|totally\s+|completely\s+)?(?:right|correct|incorrect|wrong|spot on)|you got it|nailed it|not quite|well done|spot on|on the right track|(?:you'?re|you are) onto something|good instinct|getting (?:warmer|close)|(?:that|this|it) (?:matches|fits) (?:the|your) code)\b/i;

/** True when a tutor line tells the student whether they were right. */
export function isVerdict(text: string): boolean {
  return VERDICT_OPENER.test(text) || VERDICT_PHRASE.test(text);
}

/** A run of this many words shared with the question writer's notes counts as giving the answer away. */
const LEAK_WORDS = 6;

/** A run of this many words shared with a planned question counts as asking it again. */
const REPEAT_WORDS = 8;

const words = (text: string) => text.toLowerCase().match(/[a-z0-9_]+/g) ?? [];

function sharesRun(a: string[], b: string[], n: number): boolean {
  if (a.length < n || b.length < n) return false;
  const runs = new Set<string>();
  for (let i = 0; i + n <= b.length; i++) runs.add(b.slice(i, i + n).join(' '));
  for (let i = 0; i + n <= a.length; i++) if (runs.has(a.slice(i, i + n).join(' '))) return true;
  return false;
}

/** Inputs quoted in a question, such as 'Aba' or "a!b" (two or more visible characters). */
export function quotedInputs(text: string): string[] {
  return [...text.matchAll(/(?:^|[\s(])(['"])([^'"\n]{2,30})\1(?=[\s,.?!;:)]|$)/g)].map((m) => m[2]).filter((v) => v.trim().length >= 2);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface CheckedReply {
  say: string;
  move: TutorMove;
  read?: TutorRead;
  problems: string[];
}

/**
 * Checks a tutor reply before it is spoken: the shape, the length, no code,
 * nothing from the question writer's private notes, no personal questions, and
 * a read of the student's answer. The spoken text is cleaned of markdown either way.
 */
/** A follow-up that asks for more of the same instead of about a gap ("say a little more", "explain your thinking"). */
const ASKS_FOR_MORE =
  /\b(say|tell me|talk) (a (little|bit) |some(thing)? )?more\b|\belaborate\b|\bthought process\b|\bhow (you|did you) (thought|think) (about|of)\b|\bexplain (your|that|this|it) (thinking|reasoning|again)\b|\bexpand on\b/i;

export function checkTutorReply(output: unknown, question: GeneratedQuestion): CheckedReply {
  const problems: string[] = [];
  const raw = (output ?? {}) as { say?: unknown; move?: unknown; understanding?: unknown; gap?: unknown; covers?: unknown };
  let say = spokenText(typeof raw.say === 'string' ? raw.say : '');
  // A one-word verdict opener ("Nice, ...", "Exactly! ...") is dropped rather than
  // asked for again, which would keep the student waiting for a second reply.
  const trimmed = say.replace(VERDICT_OPENER, '');
  if (trimmed !== say && (trimmed.match(/[A-Za-z0-9']+/g) ?? []).length >= 3) {
    say = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  const move = MOVES.includes(raw.move as TutorMove) ? (raw.move as TutorMove) : 'follow_up';
  if (!MOVES.includes(raw.move as TutorMove)) {
    problems.push(`"move" must be one of ${MOVES.join(', ')}.`);
  }
  let read: TutorRead | undefined;
  if (UNDERSTANDING.includes(raw.understanding as Understanding)) {
    read = {
      understanding: raw.understanding as Understanding,
      gap: typeof raw.gap === 'string' ? raw.gap.trim().slice(0, 300) : '',
      covers: Array.isArray(raw.covers) ? raw.covers.filter((c): c is string => typeof c === 'string') : []
    };
  } else {
    problems.push(`"understanding" must be one of ${UNDERSTANDING.join(', ')}: judge the student's last turn before replying.`);
  }
  if (!say) {
    problems.push('"say" is empty.');
  }
  if (words(say).length > MAX_SAY_WORDS) {
    problems.push(`"say" is longer than ${MAX_SAY_WORDS} words; it is spoken aloud, so keep it to one or two short sentences.`);
  }
  if (CODE_CHARS.test(typeof raw.say === 'string' ? raw.say : '')) {
    problems.push('"say" contains code. Never write or dictate code; refer to the student\'s lines in words.');
  }
  if (PERSONAL.test(say)) {
    problems.push('"say" asks about personal information. Talk only about the code.');
  }
  if (isVerdict(say)) {
    problems.push('"say" tells the student whether they were right. Encourage their effort instead ("Thanks for talking that through."), the same way for strong and weak answers.');
  }
  if (/\blines?\s+\d+/i.test(say)) {
    problems.push('"say" gives a line number. Say "the highlighted lines" or describe the code in words.');
  }
  if (move === 'follow_up' && ASKS_FOR_MORE.test(say)) {
    problems.push('"say" asks the student to say more or explain their thinking again. Ask one short question about the specific gap, or choose "next" if there is none.');
  }
  const sayWords = words(say);
  if (question.strongAnswerPoints.some((point) => sharesRun(sayWords, words(point), LEAK_WORDS))) {
    problems.push('"say" repeats the private question notes, which gives the answer away. Ask a question that points the student in a direction instead.');
  }
  return { say, move, ...(read ? { read } : {}), problems };
}

/** Used when the model's replies could not be used: keeps the conversation going without giving anything away. */
/**
 * Used when no usable reply came back. It moves on: a generic "say more" after
 * an answer the tutor could not judge reads as pressing for no reason.
 */
export function fallbackReply(): { say: string; move: TutorMove } {
  return { say: "Thanks for working through that with me. Let's go to the next one.", move: 'next' };
}

export interface AdaptiveCheckContext {
  id: string;
  code: { name: string; content: string }[];
  moments: Moment[];
  recordedMs: number;
  /** Questions already asked: the new one must not repeat them. */
  asked: GeneratedQuestion[];
  model: string;
  promptVersion: string;
}

/**
 * Checks the tutor's extra question like the planned ones are checked: it
 * cites lines or a moment that exist, names only things in the student's code
 * or recording, does not repeat an earlier question, and can be read aloud.
 */
export function checkAdaptiveQuestion(
  output: unknown,
  context: AdaptiveCheckContext
): { question: GeneratedQuestion | null; problems: string[] } {
  const problems: string[] = [];
  const raw = (output ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const text = str(raw.question);
  const focus = FOCUSES.includes(raw.focus as AdaptiveFocus) ? (raw.focus as AdaptiveFocus) : null;
  const type = raw.type === 'process' || raw.type === 'code' ? raw.type : null;

  if (!focus) problems.push(`"focus" must be one of ${FOCUSES.join(', ')}.`);
  if (!type) problems.push('"type" must be "process" or "code".');
  if (!text) problems.push('"question" is empty.');
  if (words(text).length > MAX_ADAPTIVE_WORDS) problems.push(`The question is longer than ${MAX_ADAPTIVE_WORDS} words; it is read aloud.`);
  if (CODE_CHARS.test(text)) problems.push('The question contains code symbols; it is read aloud, so say it in words.');
  if (PERSONAL.test(text)) problems.push('The question asks about personal information. Ask only about the code.');
  if (/\bmoment\b|\bm-\w+-s\d|-t\d{3,}/i.test(text)) problems.push('The question mentions a moment id or "moment"; describe what happened instead.');
  problems.push(...wordingProblems('The question', text));
  if (isVerdict(text)) problems.push('The question tells the student whether an earlier answer was right. Ask it without judging.');
  const textWords = words(text);
  if (context.asked.some((q) => sharesRun(textWords, words(q.text), REPEAT_WORDS))) {
    problems.push('The question repeats one already asked. Ask about the idea from a different angle.');
  }
  const reused = context.asked.flatMap((q) => quotedInputs(q.text)).filter((input) => new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(input)}([^A-Za-z0-9]|$)`, 'i').test(text));
  if (reused.length > 0) {
    problems.push(`The question uses the input "${reused[0]}", which an earlier question already used. Pick a different input so the student has to apply the idea, not repeat an answer.`);
  }
  const knownText = [
    ...context.code.map((f) => f.content),
    ...context.moments.flatMap((m) => [m.before ?? '', m.after ?? '', m.summary, m.functionName ?? ''])
  ].join('\n');
  problems.push(...groundingProblems('The question', text, knownText, context.recordedMs));

  let excerpts: QuestionExcerpt[] = [];
  let momentId: string | null = null;
  let codeRef: GeneratedQuestion['codeRef'] = null;
  if (type === 'process') {
    const moment = context.moments.find((m) => m.id === raw.moment_id);
    if (!moment) {
      problems.push(`A process question needs "moment_id" set to one of the given moments; "${String(raw.moment_id)}" is not one.`);
    } else {
      momentId = moment.id;
      excerpts = momentExcerpts(moment);
    }
  } else if (type === 'code') {
    const ref = (raw.code_ref ?? null) as { file?: unknown; start_line?: unknown; end_line?: unknown } | null;
    const file = context.code.find((f) => f.name === ref?.file);
    const start = Number(ref?.start_line);
    const end = Number(ref?.end_line);
    const lines = file?.content.split(/\r?\n/);
    if (!ref || !file || !lines) {
      problems.push('A code question needs "code_ref" naming a submitted file.');
    } else if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > lines.length) {
      problems.push(`"code_ref" cites lines ${String(ref.start_line)}-${String(ref.end_line)}, which are not in ${file.name}.`);
    } else {
      problems.push(...citedLinesProblems('The question', text, lines, start, end));
      codeRef = { file: file.name, startLine: start, endLine: end };
      excerpts = [codeExcerpt(file.name, lines, start, end)];
    }
  }

  if (problems.length > 0 || !focus || !type) return { question: null, problems };
  const points = Array.isArray(raw.strong_answer_points) ? raw.strong_answer_points.map(str).filter(Boolean).slice(0, 4) : [];
  return {
    question: {
      id: context.id,
      type,
      momentId,
      codeRef,
      concept: str(raw.concept),
      text,
      excerpts,
      rationale: str(raw.rationale),
      strongAnswerPoints: points,
      adaptive: { focus, model: context.model, promptVersion: context.promptVersion }
    },
    problems
  };
}
