import { notFound } from 'next/navigation';
import { CourseShell } from '@/components/CourseShell';
import { formatClock, formatCount, formatDuration, plural } from '@/components/format';
import { displayName, findAssignment } from '@/lib/course';
import { getAnswers, getCodeCheck, getEvaluation, getHintProgress, getQuestionSet, getSubmission, readSubmittedCode } from '@/lib/store';
import { CodeCheckReview } from '@/components/CodeCheckReview';
import type { AdaptiveFocus, AnswerSet, GeneratedQuestion, QuestionSet } from '@/lib/questions/types';
import { allQuestions } from '@/lib/questions/answers';
import { RetryQuestionsButton } from '@/components/RetryQuestionsButton';
import { RetryButton } from '@/components/RetryButton';
import { AutoRefresh } from '@/components/AutoRefresh';
import { OpenDetailsOnHash } from '@/components/OpenDetailsOnHash';
import { WatchMomentLink, replayHref } from '@/components/ReplayLink';
import { AnswerEvaluationView, HighlightedAnswer, LevelCounts } from '@/components/AnswerReview';
import { RatingPanel } from '@/components/RatingPanel';
import { CodeExcerpts } from '@/components/CodeExcerpts';
import { AuthorshipPanel } from '@/components/AuthorshipPanel';
import { getAuthorship } from '@/lib/authorship';
import { externalDetectorEnabled, refreshExternalAiCheck } from '@/lib/aidetect/run';
import { emptyFeedback, getFeedback } from '@/lib/research/feedback';
import type { AnswerEvaluation, EvaluationSet } from '@/lib/evaluation/types';
import type { FileCheck, Moment } from '@/lib/types';
import type { AnswerConversation, TutorRead } from '@/lib/voice/types';
import { LocalTime } from '@/components/LocalTime';

export const dynamic = 'force-dynamic';

const STATUS_LABELS: Record<FileCheck['status'], string> = {
  match: 'Matches',
  'whitespace-only': 'Matches (whitespace differs)',
  differs: 'Differs',
  'not-recorded': 'Not in the recording',
  'not-submitted': 'Recorded, not submitted'
};

const KIND_LABELS: Record<Moment['kind'], string> = {
  'fix-after-failed-run': 'Fix after a failed build',
  'repeated-failures': 'Repeated failed builds',
  'bulk-insert': 'Bulk insert',
  rewrite: 'Rewrite',
  'abandoned-approach': 'Removed code',
  'function-written': 'Function written'
};

export default async function InstructorSubmissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const submission = await getSubmission(id);
  if (!submission) {
    notFound();
  }
  const assignment = findAssignment(submission.assignmentId);
  const code = await Promise.all(
    submission.files.map(async (file) => ({ file, text: await readSubmittedCode(submission.id, file.name) }))
  );
  const { recording } = submission;
  const questionSet = await getQuestionSet(submission.id);
  const answers = await getAnswers(submission.id);
  const evaluation = answers ? await getEvaluation(submission.id) : null;
  const [codeCheck, hintProgress] = await Promise.all([getCodeCheck(submission.id), getHintProgress(submission.id)]);
  const [authorship, externalAiCheck] = await Promise.all([
    getAuthorship(submission).catch(() => null),
    refreshExternalAiCheck(submission.id)
  ]);
  const momentsById = new Map(submission.moments.map((m) => [m.id, m]));
  const closed = Date.now() > submission.questionsCloseAt;
  // No ratings saved yet still shows the card, empty, so the instructor can start rating.
  const feedback =
    answers && questionSet?.status === 'ready' ? ((await getFeedback(submission.id)) ?? emptyFeedback()) : null;
  const reviewLevels = new Map(
    (evaluation?.status === 'ready' ? evaluation.evaluations : []).map((e) => [e.questionId, e.level])
  );

  return (
    <CourseShell
      active="instructor"
      crumbs={[{ label: 'Instructor view', href: '/instructor' }, { label: displayName(submission) }]}
    >
      <h1>
        {displayName(submission)}: {assignment?.title ?? submission.assignmentId}
      </h1>
      <p className="lead">
        Submitted <LocalTime value={submission.submittedAt} />. Everything below describes what the recording shows. It
        is not a judgement: you decide what it means.
      </p>
      <p>
        <a className="button button-primary" href={replayHref(submission.id)}>
          Watch replay
        </a>
      </p>

      <OpenDetailsOnHash />
      <SummaryStrip
        verdict={submission.replay.verdict}
        questions={questionSet}
        answers={answers}
        evaluation={evaluation}
        closed={closed}
        closesAt={submission.questionsCloseAt}
      />

      <section className="card" id="recording">
        <h2>Recording</h2>
        <dl className="facts facts-grid">
          <div>
            <dt>Sessions</dt>
            <dd>{recording.sessionCount}</dd>
          </div>
          <div>
            <dt>Recorded time</dt>
            <dd>{formatDuration(recording.recordedMs)}</dd>
          </div>
          <div>
            <dt>Typed</dt>
            <dd>{formatCount(recording.typedChars)} characters</dd>
          </div>
          <div>
            <dt>Bulk inserted</dt>
            <dd>{formatCount(recording.bulkInsertedChars)} characters</dd>
          </div>
          <div>
            <dt>Already in files</dt>
            <dd>{formatCount(recording.preExistingChars)} characters</dd>
          </div>
          <div>
            <dt>Builds</dt>
            <dd>
              {recording.runs.passed} passed, {recording.runs.failed} failed
              {recording.runs.unknown > 0 && `, ${recording.runs.unknown} unknown`}
            </dd>
          </div>
        </dl>
        <p className="hint">
          Bulk inserted means one edit added many characters at once: a paste, autocomplete or formatting. Folder
          &ldquo;{recording.folderName}&rdquo;, exported <LocalTime value={recording.bundleCreatedAt} /> with CodeLapse{' '}
          {recording.extensionVersion}.
        </p>
      </section>

      <AuthorshipPanel
        report={authorship}
        code={code.map(({ file, text }) => ({ path: file.recordedPath, text }))}
        external={externalAiCheck}
        externalEnabled={externalDetectorEnabled()}
      />

      <section className="card">
        <h2>
          Recording check:{' '}
          {submission.replay.verdict === 'consistent' ? (
            <span className="pill pill-ok">Consistent</span>
          ) : (
            <span className="pill pill-look">Needs a look</span>
          )}
        </h2>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Result</th>
                <th scope="col">Typed</th>
                <th scope="col">Bulk inserted</th>
                <th scope="col">Already there</th>
              </tr>
            </thead>
            <tbody>
              {submission.replay.files.map((file) => (
                <tr key={file.path}>
                  <th scope="row">
                    <code>{file.path}</code>
                  </th>
                  <td>
                    <span className={`status status-${file.status}`}>{STATUS_LABELS[file.status]}</span>
                    <span className="reason">{file.reason}</span>
                  </td>
                  <td className="num">{file.authorship ? formatCount(file.authorship.typedChars) : '–'}</td>
                  <td className="num">{file.authorship ? formatCount(file.authorship.bulkInsertedChars) : '–'}</td>
                  <td className="num">{file.authorship ? formatCount(file.authorship.preExistingChars) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <details className="section" id="code">
        <summary>
          <h2>Submitted code</h2>
          <span className="muted">{plural(code.length, 'file')}</span>
        </summary>
        <div className="section-body">
          {code.map(({ file, text }) => (
            <div key={file.name} className="code-block">
              <p className="code-name">
                <code>{file.name}</code> <span className="muted">{formatCount(file.size)} bytes</span>
              </p>
              <pre>{text ?? 'This file could not be read.'}</pre>
            </div>
          ))}
        </div>
      </details>

      <CodeCheckReview submissionId={submission.id} check={codeCheck} progress={hintProgress} />

      <QuestionsSection
        submissionId={submission.id}
        set={questionSet}
        answers={answers}
        evaluation={evaluation}
        closed={closed}
        closesAt={submission.questionsCloseAt}
        momentsById={momentsById}
      />

      {feedback && questionSet && (
        <RatingPanel
          submissionId={submission.id}
          initial={feedback}
          questions={allQuestions(questionSet, answers).map((q, i) => ({
            id: q.id,
            number: i + 1,
            type: q.type,
            text: q.text,
            reviewLevel: reviewLevels.get(q.id) ?? null
          }))}
        />
      )}

      <details className="section" id="moments">
        <summary>
          <h2>Decision moments ({submission.moments.length})</h2>
        </summary>
        <div className="section-body">
          <p className="hint">
            Points in the recording worth asking about, in time order. The process questions are built from these.
          </p>
          {submission.moments.length === 0 ? (
            <p className="muted">No moments were found in this recording.</p>
          ) : (
            <ol className="moments">
              {submission.moments.map((moment) => (
                <MomentItem key={moment.id} moment={moment} showSession={recording.sessionCount > 1} submissionId={submission.id} />
              ))}
            </ol>
          )}
        </div>
      </details>
    </CourseShell>
  );
}

function MomentItem({ moment, showSession, submissionId }: { moment: Moment; showSession: boolean; submissionId: string }) {
  const failedOutput = typeof moment.evidence.failedOutput === 'string' ? moment.evidence.failedOutput : null;
  return (
    <li className="moment" id={moment.id}>
      <div className="moment-head">
        <span className={`kind kind-${moment.kind}`}>{KIND_LABELS[moment.kind]}</span>
        <span className="moment-time">
          {showSession && `Session ${moment.sessionIndex + 1} · `}
          {formatClock(moment.at)}
        </span>
        {moment.filePath && (
          <code className="moment-where">
            {moment.filePath}
            {moment.functionName && ` · ${moment.functionName}()`}
          </code>
        )}
      </div>
      <p>
        {moment.summary} <WatchMomentLink submissionId={submissionId} moment={moment} />
      </p>
      {failedOutput && (
        <details>
          <summary>Build output</summary>
          <pre>{failedOutput}</pre>
        </details>
      )}
      {(moment.before || moment.after) && (
        <div className="before-after">
          {moment.before !== undefined && (
            <div>
              <p className="code-name">Before</p>
              <pre>{moment.before || '(empty)'}</pre>
            </div>
          )}
          {moment.after !== undefined && (
            <div>
              <p className="code-name">After</p>
              <pre>{moment.after || '(empty)'}</pre>
            </div>
          )}
        </div>
      )}
      <p className="moment-id muted">
        {typeof moment.evidence.linesChanged === 'number' && `${plural(moment.evidence.linesChanged, 'line')} changed · `}
        id {moment.id}
      </p>
    </li>
  );
}

const STATUS_TEXT: Record<QuestionSet['status'], string> = {
  pending: 'Preparing',
  ready: 'Ready',
  failed: 'Failed'
};

function QuestionsSection({
  submissionId,
  set,
  answers,
  evaluation,
  closed,
  closesAt,
  momentsById
}: {
  submissionId: string;
  set: QuestionSet | null;
  answers: AnswerSet | null;
  evaluation: EvaluationSet | null;
  closed: boolean;
  closesAt: number;
  momentsById: Map<string, Moment>;
}) {
  const status = set?.status ?? 'pending';
  const answerById = new Map((answers?.answers ?? []).map((a) => [a.questionId, a.text]));
  const conversationById = new Map((answers?.conversations ?? []).map((c) => [c.questionId, c]));
  const notAnswered = closed ? 'Not answered' : 'Not answered yet';
  const reviewById = new Map(
    (evaluation?.status === 'ready' ? evaluation.evaluations : []).map((e) => [e.questionId, e])
  );

  return (
    <section className="card" id="questions">
      <h2>
        Questions and answers <span className={`q-status q-status-${status}`}>{STATUS_TEXT[status]}</span>
      </h2>
      <p className="hint">
        {set?.model ? `Written by ${set.model} (prompt ${set.promptVersion}). ` : ''}
        {answers ? (
          <>
            Answers received <LocalTime value={answers.submittedAt} />
            {answers.mode === 'voice' ? ', in a voice conversation with the tutor' : ''}.
          </>
        ) : closed ? (
          <>
            Answers closed <LocalTime value={closesAt} /> without a reply.
          </>
        ) : (
          <>
            Answers close <LocalTime value={closesAt} />.
          </>
        )}
      </p>

      {status === 'pending' && <p className="muted">The questions are being prepared. Refresh in a minute.</p>}

      {status === 'failed' && (
        <div className="callout callout-error">
          <p>
            <strong>The questions could not be prepared.</strong> {set?.error ?? 'No reason was recorded.'}
          </p>
          <p className="muted">The student sees only that their questions could not be prepared.</p>
          <RetryQuestionsButton submissionId={submissionId} />
        </div>
      )}

      {set && (set.notesForInstructor || set.injectionSignals.length > 0) && (
        <div className="callout">
          {set.injectionSignals.length > 0 && (
            <>
              <p>
                <strong>Text in the submitted files that addresses an AI or grader</strong>
              </p>
              <ul className="signal-list">
                {set.injectionSignals.map((signal) => (
                  <li key={`${signal.file}:${signal.line}`}>
                    <code>
                      {signal.file}:{signal.line}
                    </code>{' '}
                    <span className="signal-text">{signal.text}</span>
                  </li>
                ))}
              </ul>
              <p className="hint">The question writer was told to ignore such text. This is shown for you to judge.</p>
            </>
          )}
          {set.notesForInstructor && (
            <p>
              <strong>Note from the question writer:</strong> {set.notesForInstructor}
            </p>
          )}
        </div>
      )}

      {answers && status === 'ready' && <ReviewSummary submissionId={submissionId} evaluation={evaluation} />}

      {status === 'ready' && set && (
        <ol className="question-list">
          {allQuestions(set, answers).map((q) => (
            <InstructorQuestion
              key={q.id}
              question={q}
              moment={q.momentId ? momentsById.get(q.momentId) : undefined}
              submissionId={submissionId}
              answer={answerById.get(q.id)}
              conversation={conversationById.get(q.id)}
              review={reviewById.get(q.id)}
              notAnswered={notAnswered}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function InstructorQuestion({
  question,
  moment,
  answer,
  conversation,
  review,
  notAnswered,
  submissionId
}: {
  question: GeneratedQuestion;
  moment: Moment | undefined;
  submissionId: string;
  answer: string | undefined;
  conversation: AnswerConversation | undefined;
  review: AnswerEvaluation | undefined;
  notAnswered: string;
}) {
  return (
    <li className="question">
      <div className="question-meta">
        <span className={`badge badge-${question.type}`}>{question.type === 'process' ? 'Process' : 'Code'}</span>
        {question.adaptive && (
          <span className="badge badge-adaptive" title="Written by the voice tutor at the end, from the student's earlier answers">
            Adaptive · {ADAPTIVE_FOCUS_LABELS[question.adaptive.focus]}
          </span>
        )}
        {question.concept && <span className="muted">{question.concept}</span>}
        {question.type === 'process' && question.momentId && (
          <a href={`#${question.momentId}`} className="question-ref">
            {moment ? `${KIND_LABELS[moment.kind]} at ${formatClock(moment.at)}` : `Moment ${question.momentId}`}
          </a>
        )}
        {question.type === 'process' && moment && <WatchMomentLink submissionId={submissionId} moment={moment} />}
        {question.type === 'code' && question.codeRef && (
          <code className="question-ref">
            {question.codeRef.file}, lines {question.codeRef.startLine}–{question.codeRef.endLine}
          </code>
        )}
      </div>
      <p className="question-text">{question.text}</p>
      <CodeExcerpts excerpts={question.excerpts} />
      <dl className="question-notes">
        <div>
          <dt>{question.adaptive ? 'Why the tutor added this' : 'Why this was asked'}</dt>
          <dd>{question.rationale}</dd>
        </div>
        {question.strongAnswerPoints.length > 0 && (
          <div>
            <dt>A strong answer might mention</dt>
            <dd>
              <ul>
                {question.strongAnswerPoints.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
              <span className="hint">Hints for the reviewer, not an answer key: other correct answers count.</span>
            </dd>
          </div>
        )}
      </dl>
      <p className="answer-label">{conversation ? 'What the student said' : <>Student&apos;s answer</>}</p>
      {answer ? (
        <HighlightedAnswer text={answer} quotes={review?.evidenceQuotes ?? []} />
      ) : (
        <p className="muted">{notAnswered}</p>
      )}
      {conversation && <VoiceConversation conversation={conversation} />}
      {answer && review && <AnswerEvaluationView evaluation={review} />}
    </li>
  );
}

const REVIEW_STATUS: Record<EvaluationSet['status'], string> = {
  pending: 'Reviewing',
  ready: 'Reviewed',
  failed: 'Failed',
  skipped: 'Not reviewed'
};

/** The answer evaluator's overall review, shown above the questions. Instructors only. */
function ReviewSummary({ submissionId, evaluation }: { submissionId: string; evaluation: EvaluationSet | null }) {
  const status = evaluation?.status ?? 'pending';
  return (
    <div className="review-summary">
      <h3>
        Answer review <span className={`q-status q-status-${status === 'skipped' ? 'pending' : status}`}>{REVIEW_STATUS[status]}</span>
      </h3>
      <p className="hint">
        {evaluation?.model ? `Reviewed by ${evaluation.model} (prompt ${evaluation.promptVersion}). ` : ''}
        This review describes the answers; it is not a grade or a judgement of honesty. You decide.
      </p>

      {status === 'pending' && (
        <>
          <p className="muted">Reviewing answers…</p>
          <AutoRefresh everyMs={5000} />
        </>
      )}

      {status === 'failed' && (
        <div className="callout callout-error">
          <p>
            <strong>The answers could not be reviewed.</strong> {evaluation?.error ?? 'No reason was recorded.'}
          </p>
          <RetryButton url={`/api/submissions/${submissionId}/evaluation`} />
        </div>
      )}

      {status === 'ready' && evaluation && (
        <>
          <p className="review-counts">
            <LevelCounts counts={evaluation.counts} />
          </p>
          {evaluation.summary && <p>{evaluation.summary}</p>}
        </>
      )}

      {evaluation && (evaluation.notesForInstructor || evaluation.injectionSignals.length > 0) && (
        <div className="callout">
          {evaluation.injectionSignals.length > 0 && (
            <>
              <p>
                <strong>Text in the answers that addresses an AI or grader</strong>
              </p>
              <ul className="signal-list">
                {evaluation.injectionSignals.map((signal) => (
                  <li key={`${signal.file}:${signal.line}`}>
                    <code>
                      {signal.file}, line {signal.line}
                    </code>{' '}
                    <span className="signal-text">{signal.text}</span>
                  </li>
                ))}
              </ul>
              <p className="hint">The reviewer was told to ignore such text. This is shown for you to judge.</p>
            </>
          )}
          {evaluation.notesForInstructor && (
            <p>
              <strong>Note from the reviewer:</strong> {evaluation.notesForInstructor}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** One line at the top with the state of everything, plus links to the sections. */
function SummaryStrip({
  verdict,
  questions,
  answers,
  evaluation,
  closed,
  closesAt
}: {
  verdict: 'consistent' | 'inconsistent';
  questions: QuestionSet | null;
  answers: AnswerSet | null;
  evaluation: EvaluationSet | null;
  closed: boolean;
  closesAt: number;
}) {
  const qStatus = questions?.status ?? 'pending';
  const review = !answers ? null : evaluation?.status ?? 'pending';
  return (
    <div className="summary-strip">
      <div className="summary-item">
        <span className="summary-label">Recording check</span>
        {verdict === 'consistent' ? (
          <span className="pill pill-ok">Consistent</span>
        ) : (
          <span className="pill pill-look">Needs a look</span>
        )}
      </div>
      <div className="summary-item">
        <span className="summary-label">Questions</span>
        <span className={`q-status q-status-${qStatus}`}>{STATUS_TEXT[qStatus]}</span>
      </div>
      <div className="summary-item">
        <span className="summary-label">Answers</span>
        <span>
          {answers ? (
            <>
              Received <LocalTime value={answers.submittedAt} />
            </>
          ) : closed ? (
            'Closed without a reply'
          ) : (
            <>
              Open until <LocalTime value={closesAt} />
            </>
          )}
        </span>
      </div>
      <div className="summary-item">
        <span className="summary-label">Review</span>
        {review === null ? (
          <span className="muted">—</span>
        ) : review === 'ready' && evaluation ? (
          <LevelCounts counts={evaluation.counts} />
        ) : (
          <span className={`q-status q-status-${review === 'failed' ? 'failed' : 'pending'}`}>
            {REVIEW_STATUS[review]}
          </span>
        )}
      </div>
      <nav className="jump-links" aria-label="Sections">
        <a href="#recording">Recording</a>
        <a href="#questions">Questions</a>
        <a href="#code">Code</a>
        <a href="#moments">Moments</a>
      </nav>
    </div>
  );
}

const TURN_KIND_LABELS: Record<string, string> = {
  hint: 'hint',
  clarify: 'rephrased the question',
  follow_up: 'asked to say more',
  probe: 'went deeper',
  next: 'moved on'
};

const ADAPTIVE_FOCUS_LABELS: Record<AdaptiveFocus, string> = {
  gap: 'checks a gap',
  inconsistency: "checks something that didn't match",
  stretch: 'stretch question'
};

/** The tutor's private judgement of the answer it was replying to; shown only to the instructor. */
function ReadNote({ read }: { read: TutorRead }) {
  return (
    <span className={`voice-turn-read read-${read.understanding}`}>
      Tutor&apos;s read: {read.understanding}
      {read.gap ? ` · ${read.gap}` : ''}
    </span>
  );
}

/** The spoken conversation about one question, with the tutor's hints marked. */
function VoiceConversation({ conversation }: { conversation: AnswerConversation }) {
  const counts = [
    conversation.hints > 0 ? `${conversation.hints} ${conversation.hints === 1 ? 'hint' : 'hints'}` : 'no hints',
    conversation.followUps > 0 ? `${conversation.followUps} follow-up${conversation.followUps === 1 ? '' : 's'}` : null,
    conversation.clarifications > 0 ? `rephrased ${conversation.clarifications}×` : null,
    (conversation.probes ?? 0) > 0 ? 'went deeper' : null
  ].filter(Boolean);
  return (
    <details className="voice-transcript-instructor">
      <summary>
        Voice conversation <span className="muted">({counts.join(', ')})</span>
      </summary>
      {conversation.saidEarlier && conversation.saidEarlier.length > 0 && (
        <p className="hint">The student also answered this while another question was being discussed; that part is included in the answer above.</p>
      )}
      <ol className="voice-conversation">
        {conversation.turns.map((t, i) => (
          <li key={i} className={t.role === 'tutor' ? 'voice-turn-tutor' : 'voice-turn-student'}>
            {t.role === 'tutor' && t.read && <ReadNote read={t.read} />}
            <span className="voice-turn-who">{t.role === 'tutor' ? 'Tutor' : 'Student'}</span> {t.text}
            {t.role === 'tutor' && t.kind && TURN_KIND_LABELS[t.kind] && <span className="voice-turn-kind">({TURN_KIND_LABELS[t.kind]})</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}
