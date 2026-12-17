import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { processSubmission } from '../src/lib/processSubmission';
import { findAssignment } from '../src/lib/course';
import { generateQuestions } from '../src/lib/questions/generate';
import type { QuestionModel } from '../src/lib/questions/model';
import type { GeneratorOutput } from '../src/lib/questions/schema';
import type { QuestionSet } from '../src/lib/questions/types';
import type { SubmissionRecord } from '../src/lib/types';
import { buildEvaluatorPrompt } from '../src/lib/evaluation/prompt';
import { MemoryBackend } from '../src/lib/storage/memory';
import { useBackend } from '../src/lib/storage';
import { getAnswers, getEvaluation, saveQuestionSet, saveSubmission } from '../src/lib/store';
import {
  addStudentTurn,
  answersFromSession,
  applyTutorReply,
  closeSession,
  isGivingUp,
  LIMITS,
  NO_ANSWER,
  publicView,
  spokenText,
  startSession,
  VoiceError,
  MOVE_ON_LINE
} from '../src/lib/voice/session';
import { buildAdaptivePrompt, buildTutorPrompt } from '../src/lib/voice/prompt';
import { checkAdaptiveQuestion, checkTutorReply, fallbackReply, isVerdict, quotedInputs } from '../src/lib/voice/validate';
import type { GeneratedQuestion } from '../src/lib/questions/types';
import { audioExtension, isLikelyNoise, joinTurn, latestTutorStart, looksUnfinished, sttConfig, vocabularyPrompt, voiceAvailable } from '../src/lib/voice/speech';
import { joinMp3Segments } from '../src/lib/voice/mp3';
import { finishVoice, getVoiceSession, startVoice, studentTurn, tutorContext } from '../src/lib/voice/run';
import type { TutorModel } from '../src/lib/voice/tutor';
import type { TutorMove, TutorRead } from '../src/lib/voice/types';
import { needsInstructor } from '../src/proxy';

const RECORDINGS = path.resolve(__dirname, '../../../fixtures/recordings');
const DIR = path.join(RECORDINGS, 'honest-incremental');
const CODE = fs.readFileSync(path.join(DIR, 'submission', 'reverse.c'));

function record(): SubmissionRecord {
  return processSubmission({
    studentId: 'student-a',
    assignmentId: 'a3-reverse',
    bundle: { name: 'x.codelapse', bytes: fs.readFileSync(path.join(DIR, 'honest-incremental.codelapse')) },
    codeFiles: [{ name: 'reverse.c', bytes: CODE }]
  });
}

async function questionSet(rec: SubmissionRecord): Promise<QuestionSet> {
  const m1 = rec.moments.find((m) => m.kind === 'fix-after-failed-run')!;
  const m2 = rec.moments.find((m) => m.id !== m1.id)!;
  let n = 0;
  const q = (type: 'process' | 'code', extra: object) => ({
    type,
    moment_id: null,
    code_ref: null,
    concept: 'loops',
    question: `Why did you write \`part ${++n}\` this way?`,
    rationale: 'Checks the reasoning.',
    strong_answer_points: ['the loop stops halfway so each pair is swapped once'],
    ...extra
  });
  const generated: GeneratorOutput = {
    questions: [
      q('process', { moment_id: m1.id }),
      q('process', { moment_id: m2.id }),
      q('code', { code_ref: { file: 'reverse.c', start_line: 4, end_line: 6 } }),
      q('code', { code_ref: { file: 'reverse.c', start_line: 12, end_line: 14 } })
    ] as GeneratorOutput['questions'],
    notes_for_instructor: null
  };
  const writer: QuestionModel = { provider: 'test', model: 'scripted', generate: async () => ({ output: generated }) };
  const assignment = findAssignment('a3-reverse')!;
  const set = await generateQuestions(
    { record: rec, assignmentTitle: assignment.title, assignmentDescription: assignment.description, code: [{ name: 'reverse.c', content: CODE.toString('utf-8') }] },
    writer
  );
  assert.strictEqual(set.status, 'ready', set.error);
  return set;
}

/** A tutor reply as the model sends it: its read of the answer, then what it says. */
function said(say: string, move: TutorMove | string, understanding = 'partial', covers: string[] = []) {
  return { understanding, gap: understanding === 'solid' ? '' : 'did not say why', covers, say, move };
}

/** A tutor that replies from a script, and remembers the prompts it was given. */
function scriptedTutor(
  replies: unknown[],
  adaptive: unknown[] = []
): TutorModel & { prompts: { system: string; user: string }[]; adaptivePrompts: { system: string; user: string }[] } {
  const prompts: { system: string; user: string }[] = [];
  const adaptivePrompts: { system: string; user: string }[] = [];
  return {
    provider: 'featherless',
    model: 'scripted',
    prompts,
    adaptivePrompts,
    async reply(prompt) {
      prompts.push(prompt);
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return { output: next as Awaited<ReturnType<TutorModel['reply']>>['output'] };
    },
    async adaptiveQuestion(prompt) {
      adaptivePrompts.push(prompt);
      const next = adaptive.shift();
      if (next instanceof Error || next === undefined) throw next ?? new Error('no adaptive question scripted');
      return { output: next as Awaited<ReturnType<TutorModel['adaptiveQuestion']>>['output'] };
    }
  };
}

/** A valid extra question about lines 12-14 of reverse.c, as the model sends it. */
const ADAPTIVE_OUTPUT = {
  focus: 'gap',
  type: 'code',
  moment_id: null,
  code_ref: { file: 'reverse.c', start_line: 12, end_line: 14 },
  concept: 'loop bounds',
  question: 'Earlier you said the loop stops in the middle. What would happen on these lines if the string had an odd number of characters?',
  rationale: 'The student described the stopping point only after a hint.',
  strong_answer_points: ['the middle character stays in place']
};

function adaptiveQuestion(set: QuestionSet): GeneratedQuestion {
  const checked = checkAdaptiveQuestion(ADAPTIVE_OUTPUT, {
    id: 'a1',
    code: [{ name: 'reverse.c', content: CODE.toString('utf-8') }],
    moments: record().moments,
    recordedMs: record().recording.recordedMs,
    asked: set.questions,
    model: 'scripted',
    promptVersion: 'adaptive-v1'
  });
  assert.deepStrictEqual(checked.problems, []);
  return checked.question!;
}

describe('voice check: conversation rules', () => {
  let set: QuestionSet;
  before(async () => {
    set = await questionSet(record());
  });

  it('opens with a welcome and the first question, read without markdown', () => {
    const s = startSession(set, 'm', 'tutor-v1', 1000);
    assert.strictEqual(s.status, 'active');
    assert.strictEqual(s.turns.length, 1);
    assert.match(s.turns[0].text, /Question 1 of 4\. Why did you write part 1 this way\?$/);
    assert.ok(!s.turns[0].text.includes('`'));
    assert.match(s.turns[0].text, /won't give you the answers/);
    assert.deepStrictEqual(Object.keys(s.progress), set.questions.map((q) => q.id));
  });

  it('reads the next question word for word when the tutor moves on, and closes after the last', () => {
    let s = startSession(set, 'm', 'v', 0);
    for (let i = 0; i < set.questions.length; i++) {
      s = addStudentTurn(set, s, `answer ${i + 1}`, 'voice', i);
      s = applyTutorReply(set, s, { say: 'Thanks.', move: 'next' }, i);
    }
    assert.strictEqual(s.status, 'finished');
    assert.strictEqual(s.endedBy, 'completed');
    const asks = s.turns.filter((t) => t.kind === 'ask').map((t) => t.text);
    assert.strictEqual(asks.length, 4);
    assert.match(asks[1], /^Question 2 of 4\. Why did you write part 2 this way\?$/);
    assert.match(asks[3], /^Question 4 of 4\./);
    assert.match(s.turns[s.turns.length - 1].text, /all my questions/);
    assert.strictEqual(s.turns[s.turns.length - 1].kind, 'close');
    assert.throws(() => addStudentTurn(set, s, 'more', 'voice', 9), VoiceError);
  });

  it('moves on when the tutor would go past a limit, replacing its line', () => {
    let s = startSession(set, 'm', 'v', 0);
    const q1 = set.questions[0].id;
    for (let i = 0; i < LIMITS.followUps; i++) {
      s = addStudentTurn(set, s, 'it goes through the string somehow', 'voice', i);
      s = applyTutorReply(set, s, { say: 'Can you say more?', move: 'follow_up' }, i);
    }
    assert.strictEqual(s.progress[q1].followUps, LIMITS.followUps);
    assert.strictEqual(s.questionIndex, 0);
    s = addStudentTurn(set, s, 'it swaps things until the middle', 'voice', 5);
    s = applyTutorReply(set, s, { say: 'Can you say even more about the loop?', move: 'follow_up' }, 5);
    assert.strictEqual(s.questionIndex, 1, 'a third follow-up becomes "next"');
    const moved = s.turns.filter((t) => t.questionId === q1 && t.kind === 'next');
    assert.strictEqual(moved.length, 1);
    assert.ok(!moved[0].text.includes('loop'), 'the model line written to continue is not spoken');
  });

  it('turns the conversation into answers: each question\'s student turns, plus the transcript', () => {
    let s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, 'I am stuck', 'voice', 1);
    s = applyTutorReply(set, s, { say: 'What did the compiler say?', move: 'hint' }, 2);
    s = addStudentTurn(set, s, '  it wanted a ; after the declaration  ', 'typed', 3);
    s = applyTutorReply(set, s, { say: 'Thanks.', move: 'next' }, 4);
    s = closeSession(set, s, 'student', 5);
    const answers = answersFromSession(set, s, 6);
    assert.strictEqual(answers.mode, 'voice');
    assert.strictEqual(answers.answers[0].text, 'I am stuck\nit wanted a ; after the declaration');
    assert.strictEqual(answers.answers[1].text, NO_ANSWER);
    assert.strictEqual(answers.answers[3].text, NO_ANSWER);
    const c = answers.conversations![0];
    assert.strictEqual(c.hints, 1);
    assert.deepStrictEqual(
      c.turns.map((t) => `${t.role}:${t.kind ?? ''}`),
      ['tutor:ask', 'student:', 'tutor:hint', 'student:', 'tutor:next']
    );
    const view = publicView(s);
    assert.ok(!('log' in view) && !('progress' in view), 'the browser never gets prompts or counters');
  });
});

describe('voice check: tutor replies', () => {
  let set: QuestionSet;
  before(async () => {
    set = await questionSet(record());
  });
  const check = (say: string, move = 'hint') => checkTutorReply(said(say, move, 'none'), set.questions[0]);

  it('accepts a short question-style hint and cleans it for speech', () => {
    const r = check('What does `strlen` return for an *empty* string?');
    assert.deepStrictEqual(r.problems, []);
    assert.strictEqual(r.say, 'What does strlen return for an empty string?');
    assert.strictEqual(spokenText('Why does `count_vowels` call `tolower`?'), 'Why does count_vowels call tolower?');
  });

  it('rejects code, personal questions, long speeches, unknown moves and the private notes', () => {
    assert.ok(check('Try writing for (i = 0; i < n; i++) instead.').problems.some((p) => p.includes('code')));
    assert.ok(check('Before we go on, what is your student ID?').problems.some((p) => p.includes('personal')));
    assert.ok(check('word '.repeat(60)).problems.some((p) => p.includes('longer')));
    assert.ok(check('Okay.', 'answer').problems.some((p) => p.includes('move')));
    const opener = check('Good. Why would that error show up on a later line?', 'probe');
    assert.deepStrictEqual(opener.problems, [], 'a one-word verdict opener is dropped, not asked for again');
    assert.strictEqual(opener.say, 'Why would that error show up on a later line?');
    assert.strictEqual(check('Nice, you traced it step by step. What about one character?', 'probe').say, 'You traced it step by step. What about one character?');
    assert.deepStrictEqual(check('Okay. Why would that error show up on a later line?', 'probe').problems, []);
    assert.ok(check('Look at line 8. When does it stop?').problems.some((p) => p.includes('line number')));
  });

  it('welcomes encouragement but not verdicts on whether the student was right', () => {
    for (const say of [
      'Thanks for talking that through. What happens with an empty string?',
      "That's a tricky one, let's look at it together. When does the loop stop?",
      'I like that you went step by step. What if the string had one character?',
      'Nice work going step by step. What if the string had one character?',
      "Take your time, there's no rush. What does the highlighted condition check?",
      'What exactly happens when left and right meet?'
    ]) {
      assert.deepStrictEqual(check(say, 'probe').problems, [], say);
    }
    for (const say of [
      'Okay, that matches the code. What about an uppercase letter?',
      "That's right. What about an empty string?",
      'Not quite. Have a look at the loop condition again.',
      "You're correct, so what happens with one character?",
      'You got it. Why does the loop stop there?',
      "You're onto something with the capital letters. What does lower change?",
      "That's a good instinct to check. What happens next?"
    ]) {
      assert.ok(isVerdict(say), say);
      assert.ok(check(say, 'probe').problems.some((p) => p.includes('right')), say);
    }
    assert.ok(
      check('Think about how the loop stops halfway so each pair is swapped once.').problems.some((p) => p.includes('private'))
    );
  });

  it('gives the tutor the question, its notes, the conversation and the moves left', () => {
    let s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, 'Can you explain the question?', 'voice', 1);
    const q = set.questions[0];
    const prompt = buildTutorPrompt({
      assignmentTitle: 'A3',
      code: [{ name: 'reverse.c', content: CODE.toString('utf-8') }],
      moments: record().moments,
      question: q,
      questionNumber: 1,
      questionCount: 4,
      turns: s.turns,
      progress: s.progress[q.id]
    });
    assert.match(prompt.system, /Never give the answer/);
    assert.match(prompt.system, /personal information/);
    assert.ok(prompt.user.includes(q.text));
    assert.ok(prompt.user.includes('<question_notes>'));
    assert.ok(prompt.user.includes('Student: Can you explain the question?'));
    assert.match(prompt.user, /hint 2 of 2 left/);
    assert.match(prompt.user, /What happened:/, 'a process question carries its evidence');
  });
});

describe('voice check: adaptive questioning', () => {
  let set: QuestionSet;
  const read = (understanding: TutorRead['understanding'], covers: string[] = []): TutorRead => ({ understanding, gap: '', covers });
  before(async () => {
    set = await questionSet(record());
  });

  it('keeps the tutor\'s read of each answer, but never sends it to the student', () => {
    const r = checkTutorReply(said('Thanks for walking me through that.', 'next', 'solid'), set.questions[0]);
    assert.deepStrictEqual(r.problems, []);
    assert.deepStrictEqual(r.read, { understanding: 'solid', gap: '', covers: [] });
    assert.ok(
      checkTutorReply({ say: 'Okay.', move: 'next' }, set.questions[0]).problems.some((p) => p.includes('understanding')),
      'a reply without a read is asked for again'
    );
    let s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, 'it swaps from both ends until they meet', 'voice', 1);
    s = applyTutorReply(set, s, { ...r }, 2);
    assert.strictEqual(s.turns[s.turns.length - 2].read?.understanding, 'solid');
    assert.ok(!JSON.stringify(publicView(s)).includes('understanding'));
  });

  it('moves on after a solid answer, and asks about a gap only once', () => {
    const gap = (understanding: TutorRead['understanding'], text: string): TutorRead => ({ understanding, gap: text, covers: [] });
    // A solid answer moves on, whether the model wanted to go deeper or ask again.
    for (const move of ['probe', 'follow_up'] as const) {
      let s = startSession(set, 'm', 'v', 0);
      s = addStudentTurn(set, s, 'a solid answer', 'voice', 1);
      s = applyTutorReply(set, s, { say: 'What if the string were empty?', move, read: read('solid') }, 2);
      assert.strictEqual(s.questionIndex, 1, `${move} after a solid answer becomes "next"`);
      assert.strictEqual(s.turns[s.turns.length - 2].text, MOVE_ON_LINE);
    }
    // A follow-up with no named gap moves on too.
    let s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, 'a partial answer', 'voice', 1);
    s = applyTutorReply(set, s, { say: 'Why is that?', move: 'follow_up', read: gap('partial', '') }, 2);
    assert.strictEqual(s.questionIndex, 1, 'nothing specific to ask about');
    // One follow-up about a named gap, then on.
    s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, 'a partial answer', 'voice', 1);
    s = applyTutorReply(set, s, { say: 'What happens with one character?', move: 'follow_up', read: gap('partial', 'single character case') }, 2);
    assert.strictEqual(s.questionIndex, 0);
    s = addStudentTurn(set, s, 'still partial', 'voice', 3);
    s = applyTutorReply(set, s, { say: 'And with two?', move: 'follow_up', read: gap('partial', 'single character case') }, 4);
    assert.strictEqual(s.questionIndex, 1, 'a second follow-up becomes "next"');
  });

  it('notices a spoken turn cut off mid-sentence, so the page keeps listening', () => {
    // Real pilot turns cut off by a pause, and complete ones.
    for (const t of [
      'It checks the first and the last character and',
      'If the current index of s is current, is, uh,',
      'and therefore we will be able to',
      'A student says,',
      'Left starts at 0 and right at the end, so it swaps a and C, and then, um.',
      'I used tolower and.'
    ]) {
      assert.ok(looksUnfinished(t), t);
    }
    assert.strictEqual(joinTurn('a parenthesis was missing in the loop, and', 'So I added it.'), 'a parenthesis was missing in the loop, and so I added it.');
    assert.strictEqual(joinTurn('and then', 'I added it.'), 'and then I added it.', '"I" stays a capital');
    for (const t of ['Two names were waiting on the left and one was on the right.', 'So it matches the case for a.', 'I think so.', 'Can you explain this question?', "That's all.", 'Yes', 'It returns True!']) {
      assert.ok(!looksUnfinished(t), t);
    }
  });

  it('never asks the student to say more or re-explain', () => {
    for (const say of [
      'Take your time. Could you say a little more about how you thought about that?',
      'Can you elaborate on that?',
      'Could you walk me through your thought process?',
      'Can you explain your thinking again?'
    ]) {
      assert.ok(checkTutorReply(said(say, 'follow_up'), set.questions[0]).problems.some((p) => p.includes('say more')), say);
    }
    assert.deepStrictEqual(checkTutorReply(said('What happens with just one character?', 'follow_up'), set.questions[0]).problems, []);
    assert.deepStrictEqual(fallbackReply().move, 'next', 'when no usable reply comes back, the tutor moves on');
  });

  it('moves on the second time the student says they have nothing more', () => {
    for (const t of ["That's all I can say.", 'No idea, sorry.', 'Hmm, I still do not know.', "I'm not sure."]) assert.ok(isGivingUp(t), t);
    for (const t of ['It skips the spaces, so only letters are compared.', "I'm not sure, but I think left moves past the comma until it reaches a letter."]) {
      assert.ok(!isGivingUp(t), t);
    }
    let s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, "I don't know.", 'voice', 1);
    s = applyTutorReply(set, s, { say: 'No worries. Have a look at the loop condition.', move: 'hint', read: read('none') }, 2);
    assert.strictEqual(s.questionIndex, 0, 'one hint after the first time');
    s = addStudentTurn(set, s, "That's all I can say.", 'voice', 3);
    s = applyTutorReply(set, s, { say: 'Try one character in your head.', move: 'hint', read: read('none') }, 4);
    assert.strictEqual(s.questionIndex, 1, 'the second time, the next question is asked');
    assert.strictEqual(s.turns[s.turns.length - 2].kind, 'next');
  });

  it('notices when a later question was answered early, and counts what was said for it', () => {
    let s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, 'I also used a loop to the middle for the swap', 'voice', 1);
    s = applyTutorReply(set, s, { say: 'Thanks.', move: 'next', read: read('partial', ['q3', 'q1', 'zz']) }, 2);
    assert.deepStrictEqual(s.turns[s.turns.length - 2].read?.covers, ['q3'], 'only later planned questions count');
    s = addStudentTurn(set, s, 'second answer', 'voice', 3);
    s = applyTutorReply(set, s, { say: 'Thanks.', move: 'next', read: read('partial', ['q3']) }, 4);
    assert.deepStrictEqual(s.turns[s.turns.length - 2].read?.covers, [], 'a repeated claim does not attach another turn');
    const ask = s.turns[s.turns.length - 1];
    assert.strictEqual(ask.questionId, 'q3');
    assert.match(ask.text, /^Question 3 of 4\. You touched on this earlier/);
    s = addStudentTurn(set, s, 'nothing to add', 'voice', 5);
    const answers = answersFromSession(set, closeSession(set, s, 'student', 6), 7);
    assert.strictEqual(
      answers.answers.find((a) => a.questionId === 'q3')?.text,
      '(Said during question 1:) I also used a loop to the middle for the swap\nnothing to add'
    );
    assert.strictEqual(answers.conversations?.find((c) => c.questionId === 'q3')?.saidEarlier?.[0].duringQuestionId, 'q1');
  });

  it('asks one extra question after the planned ones, shows its code, and saves its answer', () => {
    const extra = adaptiveQuestion(set);
    assert.strictEqual(extra.excerpts[0].label, 'reverse.c, lines 12-14');
    let s = startSession(set, 'm', 'v', 0);
    for (let i = 0; i < 4; i++) {
      s = addStudentTurn(set, s, `answer ${i + 1}`, 'voice', i);
      s = applyTutorReply(set, s, { say: 'Thanks.', move: 'next', read: read('partial') }, i, i === 3 ? extra : null);
    }
    assert.strictEqual(s.status, 'active');
    assert.strictEqual(s.questionIndex, 4);
    const view = publicView(s);
    assert.deepStrictEqual(Object.keys(view.extraQuestions[0]).sort(), ['excerpts', 'id', 'text', 'type']);
    s = addStudentTurn(set, s, 'the middle character stays', 'voice', 9);
    s = applyTutorReply(set, s, { say: 'Thanks.', move: 'next', read: read('solid') }, 10, extra);
    assert.strictEqual(s.status, 'finished', 'only one extra question');
    const answers = answersFromSession(set, s, 11);
    assert.strictEqual(answers.answers.length, 5);
    assert.strictEqual(answers.adaptiveQuestions?.length, 1);
  });

  it('checks the extra question like a planned one', () => {
    const base = {
      id: 'a1',
      code: [{ name: 'reverse.c', content: CODE.toString('utf-8') }],
      moments: record().moments,
      recordedMs: record().recording.recordedMs,
      asked: set.questions,
      model: 'm',
      promptVersion: 'adaptive-v1'
    };
    const problems = (change: object) => checkAdaptiveQuestion({ ...ADAPTIVE_OUTPUT, ...change }, base).problems.join(' ');
    assert.match(problems({ code_ref: { file: 'reverse.c', start_line: 12, end_line: 400 } }), /not in reverse\.c/);
    assert.match(problems({ question: 'Why does `quicksort_helper` recurse here?' }), /quicksort_helper/);
    assert.match(problems({ question: set.questions[2].text }), /repeats/);
    assert.match(problems({ question: 'What happens when i == j on these lines?' }), /code symbols/);
    assert.match(problems({ question: 'What does the comparison on line 8 do when the two pointers meet?' }), /line number/);
    assert.deepStrictEqual(quotedInputs(`Let's try 'Aba' and "a!b", or ' '.`), ['Aba', 'a!b']);
    const askedAbba = { ...base, asked: [{ ...set.questions[0], text: "What does your loop do with the word 'abba'?" }] };
    assert.match(checkAdaptiveQuestion({ ...ADAPTIVE_OUTPUT, question: 'Picture abba again: what happens on these lines?' }, askedAbba).problems.join(' '), /already used/);
    assert.match(problems({ question: 'Earlier you were right about the loop. What happens with an empty string?' }), /whether an earlier answer was right/);
    assert.match(problems({ type: 'process', moment_id: 'nope' }), /moment_id/);
    assert.match(problems({ focus: 'grade' }), /focus/);
  });

  it('gives the tutor the earlier answers, its reads and the questions still to come', () => {
    let s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, 'first answer', 'voice', 1);
    s = applyTutorReply(set, s, { say: 'Thanks.', move: 'next', read: { understanding: 'partial', gap: 'no why', covers: [] } }, 2);
    s = addStudentTurn(set, s, 'second answer', 'voice', 3);
    const prompt = buildTutorPrompt(tutorContext(set, s, { assignmentTitle: 'A3', code: [{ name: 'reverse.c', content: CODE.toString('utf-8') }], moments: record().moments }));
    assert.match(prompt.user, /Question 1: .*\n {2}Student said: first answer\n {2}your read: partial \(no why\)/);
    assert.match(prompt.user, /q3 \(question 3\):/);
    assert.ok(!/q2 \(question 2\)/.test(prompt.user), 'the current question is not listed as still to come');
    assert.match(prompt.user, /follow_up 1 of 1 left/);
    assert.ok(!/probe/.test(prompt.user + prompt.system), 'no harder questions after a solid answer');
    assert.match(prompt.system, /"next": the answer is solid/);
    assert.match(prompt.system, /Never ask them to say more, elaborate, explain their thinking/);
    const adaptive = buildAdaptivePrompt({
      assignmentTitle: 'A3',
      code: [{ name: 'reverse.c', content: CODE.toString('utf-8') }],
      moments: record().moments,
      discussed: [{ question: set.questions[0], number: 1, turns: s.turns.filter((t) => t.questionId === 'q1'), hints: 0 }]
    });
    assert.match(adaptive.system, /"inconsistency"/);
    assert.match(adaptive.user, /Tutor's last read: partial \(no why\)/);
  });

  it('ends normally when no usable extra question comes back', async () => {
    useBackend(new MemoryBackend());
    try {
      const rec = { ...record(), id: 'voice-adaptive', questionsCloseAt: Date.now() + 3600_000 };
      await saveSubmission(rec, { name: 'x.codelapse', bytes: new Uint8Array([1]) }, [{ name: 'reverse.c', bytes: CODE }]);
      const own = await questionSet(rec);
      await saveQuestionSet(rec.id, own);
      await startVoice(rec.id);
      for (let i = 0; i < 3; i++) await studentTurn(rec.id, `answer ${i}`, 'typed', null, scriptedTutor([said('Thanks.', 'next')]));
      const tutor = scriptedTutor([said('Thanks.', 'next')], [{ ...ADAPTIVE_OUTPUT, question: 'Why `nope_name`?' }, new Error('timeout')]);
      const s = await studentTurn(rec.id, 'answer 3', 'typed', null, tutor);
      assert.strictEqual(s.status, 'finished');
      assert.strictEqual(tutor.adaptivePrompts.length, 2);
      assert.match(tutor.adaptivePrompts[1].user, /could not be used/);
      assert.ok(s.adaptiveLog?.[1].fallback);
      assert.strictEqual((await getAnswers(rec.id))?.answers.length, 4);
    } finally {
      useBackend(null);
    }
  });
});

describe('voice check: answer review', () => {
  it('shows the reviewer the conversation and how to weigh hints, only for voice answers', async () => {
    const rec = record();
    const set = await questionSet(rec);
    let s = startSession(set, 'm', 'v', 0);
    s = addStudentTurn(set, s, 'no idea', 'voice', 1);
    s = applyTutorReply(set, s, { say: 'What did the build say?', move: 'hint' }, 2);
    s = addStudentTurn(set, s, 'it said expected a semicolon', 'voice', 3);
    const answers = answersFromSession(set, closeSession(set, s, 'student', 4), 5);
    const context = { questions: set, answers, moments: rec.moments, code: [{ name: 'reverse.c', content: CODE.toString('utf-8') }], assignmentTitle: 'A3' };
    const voice = buildEvaluatorPrompt(context);
    assert.match(voice.system, /given out loud/);
    assert.ok(voice.user.includes('<conversation hints="1" follow_ups="0">'));
    assert.ok(voice.user.includes('Tutor (hint): What did the build say?'));
    const extra = adaptiveQuestion(set);
    let t = startSession(set, 'm', 'v', 0);
    t = addStudentTurn(set, t, 'it swaps until the middle', 'voice', 1);
    t = applyTutorReply(set, t, { say: 'What if it were empty?', move: 'follow_up', read: { understanding: 'partial', gap: 'SECRET-GAP', covers: [] } }, 2);
    const withExtra = answersFromSession(set, closeSession(set, t, 'student', 3), 4);
    const adaptiveSet = { ...withExtra, adaptiveQuestions: [extra], answers: [...withExtra.answers, { questionId: 'a1', text: 'it stays put' }] };
    const merged = buildEvaluatorPrompt({ ...context, questions: { ...set, questions: [...set.questions, extra] }, answers: adaptiveSet });
    assert.ok(merged.user.includes('<question id="a1" type="code" origin="adaptive" focus="gap">'));
    assert.ok(merged.user.includes('Tutor (asked to say more): What if it were empty?'));
    assert.ok(!merged.user.includes('SECRET-GAP'), "the tutor's private read is not shown to the reviewer");
    assert.match(merged.user, /Review all 5 answers/);
    const written = buildEvaluatorPrompt({ ...context, answers: { submittedAt: 1, answers: answers.answers } });
    assert.ok(!written.system.includes('given out loud'));
    assert.ok(!written.user.includes('<conversation'));
  });
});

describe('voice check: joining the tutor audio', () => {
  // MPEG-2 Layer III, 64 kbps, 24 kHz, mono: 192-byte frames, as Kokoro sends.
  const FRAME = 192;
  function frame(fill: number, xing?: { frames: number; bytes: number }): Uint8Array {
    const f = new Uint8Array(FRAME).fill(fill);
    f.set([0xff, 0xf3, 0x84, 0xc4]);
    if (xing) {
      f.set([...'Xing'].map((c) => c.charCodeAt(0)), 13);
      f.set([0, 0, 0, 0x0f], 17);
      new DataView(f.buffer).setUint32(21, xing.frames);
      new DataView(f.buffer).setUint32(25, xing.bytes);
    }
    return f;
  }
  const concat = (parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

  it('keeps one header for the whole stream, so players read every sentence', () => {
    const sentence1 = [frame(0, { frames: 3, bytes: 4 * FRAME }), frame(1), frame(2), frame(3)];
    const sentence2 = [frame(0, { frames: 2, bytes: 3 * FRAME }), frame(4), frame(5)];
    const out = joinMp3Segments(concat([...sentence1, ...sentence2]));
    assert.strictEqual(out.length, 6 * FRAME);
    const view = new DataView(out.buffer, out.byteOffset);
    assert.strictEqual(String.fromCharCode(...out.subarray(13, 17)), 'Xing');
    assert.strictEqual(view.getUint32(17), 0x7);
    assert.strictEqual(view.getUint32(21), 5, 'frame count covers both sentences');
    assert.strictEqual(view.getUint32(25), 6 * FRAME, 'byte count is the whole file');
    assert.deepStrictEqual([1, 2, 3, 4, 5].map((n) => out[(n * FRAME) + 100]), [1, 2, 3, 4, 5], 'audio frames kept in order');
    assert.ok(!Buffer.from(out.subarray(FRAME)).includes('Xing'), 'no second header');
  });

  it('leaves anything that is not MP3 alone', () => {
    const notMp3 = new Uint8Array([1, 2, 3, 4, 5]);
    assert.strictEqual(joinMp3Segments(notMp3), notMp3);
  });
});

describe('voice check: speech settings', () => {
  it('uses Groq when its key is set, or an explicitly chosen provider', () => {
    assert.strictEqual(sttConfig({}), null);
    assert.strictEqual(sttConfig({ GROQ_API_KEY: 'g' })?.model, 'whisper-large-v3-turbo');
    assert.strictEqual(sttConfig({ GROQ_API_KEY: 'g', CODELAPSE_STT_MODEL: 'whisper-large-v3' })?.model, 'whisper-large-v3');
    assert.strictEqual(sttConfig({ OPENAI_API_KEY: 'o' }), null, 'OpenAI only when chosen');
    assert.strictEqual(sttConfig({ OPENAI_API_KEY: 'o', CODELAPSE_STT_PROVIDER: 'openai' })?.name, 'OpenAI');
    assert.strictEqual(sttConfig({ CODELAPSE_STT_PROVIDER: 'custom', CODELAPSE_STT_BASE_URL: 'http://x' }), null);
    assert.ok(voiceAvailable({ FEATHERLESS_API_KEY: 'f', GROQ_API_KEY: 'g' }));
    assert.ok(!voiceAvailable({ FEATHERLESS_API_KEY: 'f' }));
    assert.ok(!voiceAvailable({ FEATHERLESS_API_KEY: 'f', GROQ_API_KEY: 'g', CODELAPSE_VOICE: 'off' }));
  });

  it('helps the recogniser with the student\'s own names and drops invented lines', () => {
    const prompt = vocabularyPrompt([{ content: CODE.toString('utf-8') }], 'C');
    assert.match(prompt, /reverse/);
    assert.match(prompt, /count_vowels/);
    assert.ok(isLikelyNoise('Thank you.'));
    assert.ok(isLikelyNoise('  '));
    assert.ok(!isLikelyNoise('Thank you, the loop stops halfway.'));
    assert.strictEqual(audioExtension('audio/webm;codecs=opus'), 'webm');
    assert.strictEqual(audioExtension('audio/mp4'), 'm4a');
    assert.strictEqual(audioExtension('video/mp4'), null);
  });

  it('leaves the voice routes open to students', () => {
    const req = (p: string) => ({ method: 'POST', nextUrl: { pathname: p } }) as Parameters<typeof needsInstructor>[0];
    assert.ok(!needsInstructor(req('/api/submissions/abc/voice')));
    assert.ok(!needsInstructor(req('/api/submissions/abc/voice/turn')));
  });
});

describe('voice check: running a conversation', () => {
  let rec: SubmissionRecord;
  let set: QuestionSet;
  beforeEach(async () => {
    useBackend(new MemoryBackend());
    rec = { ...record(), id: 'voice-test', questionsCloseAt: Date.now() + 3600_000 };
    await saveSubmission(rec, { name: 'x.codelapse', bytes: new Uint8Array([1]) }, [{ name: 'reverse.c', bytes: CODE }]);
    set = await questionSet(rec);
    await saveQuestionSet(rec.id, set);
  });
  after(() => useBackend(null));

  it('hands over the settled reply before saving, so the voice can be made meanwhile', async () => {
    await startVoice(rec.id);
    let seen: number | null = null;
    const s = await studentTurn(rec.id, 'my answer', 'typed', null, scriptedTutor([said('What would change with one character?', 'follow_up')]), Date.now(), (ready) => {
      seen = ready.turns.length;
    });
    assert.strictEqual(seen, s.turns.length, 'the caller sees the conversation that is then saved');
    assert.strictEqual((await getVoiceSession(rec.id))?.session.turns.length, s.turns.length);
    assert.strictEqual(latestTutorStart(s.turns), s.turns.length - 1, 'only the newest tutor line is new');
    assert.strictEqual(latestTutorStart([{ role: 'tutor' }]), 0);
  });

  it('retries a reply that breaks the rules, then saves the answers when the last question is done', async () => {
    await startVoice(rec.id);
    const again = await startVoice(rec.id);
    assert.strictEqual(again.turns.length, 1, 'starting twice returns the same conversation');

    const tutor = scriptedTutor([said('Write if (x) { y; } there.', 'hint', 'none'), said('What did the compiler point at?', 'hint', 'none')]);
    let s = await studentTurn(rec.id, 'I forget', 'voice', { at: 1, model: 'w', ms: 5, audioBytes: 100, chars: 8 }, tutor);
    assert.strictEqual(tutor.prompts.length, 2);
    assert.match(tutor.prompts[1].user, /could not be used/);
    assert.strictEqual(s.turns[s.turns.length - 1].text, 'What did the compiler point at?');
    assert.strictEqual(s.log.length, 2);
    assert.strictEqual(s.transcriptions[0].questionId, set.questions[0].id);

    for (let i = 0; i < 3; i++) {
      s = await studentTurn(rec.id, `my answer ${i}`, 'typed', null, scriptedTutor([said('Thanks.', 'next')]));
    }
    const last = scriptedTutor([said('Thanks.', 'next')], [ADAPTIVE_OUTPUT]);
    s = await studentTurn(rec.id, 'my answer 3', 'typed', null, last);
    assert.strictEqual(s.status, 'active', 'an extra question follows the planned ones');
    assert.strictEqual(s.adaptiveQuestions?.[0].id, 'a1');
    assert.match(s.turns[s.turns.length - 1].text, /^One more question, based on what you've told me\. Earlier you said/);
    assert.ok(last.adaptivePrompts[0].user.includes('Student: my answer 0'), 'the extra question is written from the answers');
    assert.strictEqual(s.adaptiveLog?.length, 1);
    s = await studentTurn(rec.id, 'the middle one stays put', 'voice', null, scriptedTutor([said("Thanks for working through that. Let's go to the next one.", 'next', 'solid')]));
    assert.strictEqual(s.status, 'finished');
    assert.strictEqual(s.turns[s.turns.length - 2].text, 'Thanks for working through that.', 'no "next one" before the closing line');
    const answers = await getAnswers(rec.id);
    assert.strictEqual(answers?.mode, 'voice');
    assert.strictEqual(answers?.answers[0].text, 'I forget\nmy answer 0');
    assert.strictEqual(answers?.answers.find((a) => a.questionId === 'a1')?.text, 'the middle one stays put');
    assert.strictEqual(answers?.adaptiveQuestions?.[0].adaptive?.focus, 'gap');
    assert.strictEqual((await getEvaluation(rec.id))?.status, 'pending', 'the review is queued like written answers');
    await assert.rejects(studentTurn(rec.id, 'late', 'typed', null, scriptedTutor([])), /already submitted/);
  });

  it('falls back to a neutral line when the tutor keeps failing', async () => {
    await startVoice(rec.id);
    const s = await studentTurn(rec.id, 'hello', 'voice', null, scriptedTutor([new Error('timeout'), new Error('timeout')]));
    const last = s.turns[s.turns.length - 2];
    assert.strictEqual(last.kind, 'next', 'it moves on instead of asking for more');
    assert.match(last.text, /next one/);
    assert.ok(s.log[s.log.length - 1].fallback);
  });

  it('lets the student end early, saving what they said', async () => {
    await startVoice(rec.id);
    await studentTurn(rec.id, 'first thought', 'voice', null, scriptedTutor([said('Thanks.', 'next')]));
    const s = await finishVoice(rec.id);
    assert.strictEqual(s.endedBy, 'student');
    const answers = await getAnswers(rec.id);
    assert.strictEqual(answers?.answers[0].text, 'first thought');
    assert.strictEqual(answers?.answers[1].text, NO_ANSWER);
    assert.strictEqual((await getVoiceSession(rec.id))?.session.status, 'finished');
  });

  it('refuses once the answer window has closed', async () => {
    await saveSubmission({ ...rec, questionsCloseAt: Date.now() - 1 }, { name: 'x.codelapse', bytes: new Uint8Array([1]) }, []);
    await assert.rejects(startVoice(rec.id), (err: unknown) => err instanceof VoiceError && err.status === 410);
  });
});
