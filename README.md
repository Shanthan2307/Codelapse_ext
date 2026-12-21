# CodeLapse

**Do students understand the code they submit?** CodeLapse finds out by looking at *how* the code was written, not only the finished file. A VS Code extension records a student's work on an assignment. When they submit, an AI writes four questions about that student's own decisions and code, and the student answers them in writing or in a short spoken conversation with an AI tutor. A second AI reviews the answers for the instructor, who makes the final judgement.

CodeLapse is a research project. It is being piloted with student testers on a small demo course.

- **Live pilot site:** https://codelapse-pilot.vercel.app (the instructor pages need the instructor password)
- **VS Code extension:** [`codelapse-0.1.0.vsix`](https://github.com/Shanthan2307/Codelapse_ext/releases/tag/v0.1.0-pilot) on the pilot release
- **Research plan:** [docs/RESEARCH_PILOT.md](docs/RESEARCH_PILOT.md)

## Demo

A student submits the Valid Palindrome assignment (Python) and answers the questions in a voice check with the AI tutor: the tutor asks about the student's own code, they explain it aloud, the tutor follows up, gives a hint where needed, and adds one extra question based on what the student said.

https://github.com/user-attachments/assets/465adf96-a858-4caa-a46d-c105f5ca5166

*7 min 46 s, with sound. If the player doesn't load, [download the full-quality 1080p video](https://github.com/Shanthan2307/Codelapse_ext/releases/download/v0.1.0-pilot/codelapse-demo-1080p.mp4) (18 MB).*

## Contents

- [The research question](#the-research-question)
- [How it works](#how-it-works)
- [Features at a glance](#features-at-a-glance)
- [Quick start](#quick-start)
- [The VS Code extension](#the-vs-code-extension)
- [The submission site](#the-submission-site)
- [Choosing the AI](#choosing-the-ai)
- [Research data](#research-data)
- [Development](#development)
- [Repository structure](#repository-structure)
- [Documentation](#documentation)

## The research question

A finished program says little about whether the student who submitted it understands it: it could have been written carefully, pasted from a chat assistant, or copied from a classmate. Asking the student about their work is the most reliable check, but an instructor can't interview every student about every assignment.

CodeLapse tests whether an AI can do that conversation well, using two kinds of question:

- **Process questions** about decisions visible in the student's recording, for example: "After your first build failed, you edited the `while` line. What was going wrong, and how did your edit fix it?"
- **Code questions** about specific lines of the final code, for example: "For the input `"a, b a"`, what does `is_palindrome` return, and how do the highlighted loops move `left` and `right`?"

The pilot asks two things:

1. **Do process questions separate understanding better than code questions?** A student who wrote the code should find questions about their own decisions easy, while one who copied it should not.
2. **Does the AI reviewer agree with the instructor?** The instructor rates every AI review, so the agreement can be measured.

No part of CodeLapse says that a student cheated. It shows what the recording and the answers contain, and leaves the judgement to the instructor.

## How it works

```mermaid
flowchart TB
    A["Student writes code in VS Code<br/>(the CodeLapse extension records edits and runs)"] --> B["Student uploads the .codelapse recording<br/>and the code to the submission site"]
    B --> D["Replay check: does the recording<br/>end at the submitted code?"]
    B --> E["AI writes 4 questions from<br/>the recording and the code"]
    B --> F["AI code check, with<br/>step-by-step hints for the student"]
    E --> G["Student answers by voice<br/>(AI tutor) or in writing"]
    G --> H["A second AI reviews the answers"]
    D --> I["Instructor view: replay, answers, reviews,<br/>signs of AI use, ratings, research export"]
    F --> I
    H --> I
```

1. **Record.** The student chooses their assignment folder in VS Code. CodeLapse records the edits, the builds and runs, and the switches between files in that folder only. Nothing leaves the computer until the student uploads it.
2. **Submit.** The student exports a `.codelapse` file and uploads it with their code on the course site.
3. **Check.** The site replays the recording to check that it really ends at the submitted code, and finds the *decision moments* worth asking about (a fix after a failed build, a large paste, a rewrite).
4. **Ask.** An AI writes four questions for that student: two about decisions in their recording and two about lines of their code. The student has one hour to answer, either by typing or in a voice conversation with an AI tutor that can rephrase a question, follow up and give hints, but never gives the answer.
5. **Review.** A second AI model scores each answer for the instructor (specificity, consistency with the code, reasoning), quoting the student's own words as evidence.
6. **Judge.** The instructor sees everything side by side, can watch the replay at any moment, rates the AI's reviews, and exports pseudonymised data for analysis.

## Features at a glance

| Part | What it does |
|---|---|
| **Recording** (VS Code extension) | Records one chosen folder: typing, large pastes, builds and runs with pass or fail, and file switches. Replays the work as a timelapse with metrics. |
| **Replay check** | Checks that the recording ends at the submitted code, file by file. |
| **Adaptive questions** | Four questions per student, written from their own recording and code, checked automatically for made-up lines, repeats and given-away answers. |
| **Voice check** | A spoken conversation with an encouraging AI tutor. It follows up on gaps, gives hints, and adds one extra question at the end based on what the student said. |
| **Code check** | An AI traces the code by hand on four to six inputs, and if something is wrong shows the student hints, one at a time, that lead them to the mistake without giving the fix. |
| **Answer review** | A different model scores every answer for the instructor, with quotes from the answer as evidence. |
| **Signs of AI use** | Traces every line of the final code to where it first appeared (typed, pasted, or never recorded), and flags patterns such as transcribing from another screen. |
| **Compare students** | Finds pairs of submissions with similar code, the same pasted blocks, or shared answer wording. |
| **Research tools** | Instructor ratings of every review, CSV/JSON export with participant codes, and a SQLite research database. |

## Quick start

### Students

Assignments come in **C**, **Python** and **Java**. Each has a PDF brief on its assignment page. You need VS Code 1.93 or newer, plus a C compiler (`gcc --version`), Python 3.10+ (`python3 --version`) or a JDK (`javac -version`). The full guide, with troubleshooting, is [docs/TESTER_GUIDE.md](docs/TESTER_GUIDE.md).

1. **Install the extension.** Download `codelapse-0.1.0.vsix` from the [pilot release](https://github.com/Shanthan2307/Codelapse_ext/releases/tag/v0.1.0-pilot) (under **Assets**). In VS Code, open **Extensions**, click **`···`**, choose **Install from VSIX…** and pick the file. A short walkthrough opens.
2. **Choose your assignment folder.** Create an empty folder, open it in VS Code, and click **CodeLapse: Choose folder** in the status bar. Only this folder is recorded.
3. **Write and run your code as usual,** in the VS Code terminal (for example `python3 palindrome.py` or `gcc -Wall -o reverse reverse.c && ./reverse`). Your edits and runs are recorded on your computer.
4. **Export your recording.** Run **CodeLapse: Export Assignment Bundle** from the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`). This saves a `.codelapse` file.
5. **Open the submission page.** Click **Open Submission Page** in the message that appears. The first time, VS Code asks for the site address; use the one your instructor gives you (for the pilot, https://codelapse-pilot.vercel.app).
6. **Submit.** On your assignment's page, pick your name, drop in the `.codelapse` file and your code, and click **Submit Assignment**.
7. **Answer the four questions** on the page that opens, by voice or in writing. You have one hour from submitting.

### Instructors

The pilot runs on the hosted site: open https://codelapse-pilot.vercel.app/instructor and enter the instructor password. Each row shows a student's recording, the replay check, their questions, answers and the AI's review. After a session:

1. Open each student's page and fill in **Your ratings**: whether you agree with each review, and whether each question was useful.
2. Use **Compare students** to see which submissions resemble each other more than usual.
3. Download the **Research export** (CSV) from the instructor view. Names are replaced by participant codes.

To run the site on your own laptop instead (students on the same Wi-Fi), see [docs/RUNNING_THE_DEMO.md](docs/RUNNING_THE_DEMO.md). To host your own copy on Vercel and Supabase, see [Hosting on Vercel with Supabase](docs/RESEARCH_PILOT.md#hosting-on-vercel-with-supabase).

**If something goes wrong**

| Problem | What to do |
|---|---|
| Questions say they couldn't be prepared | The instructor page shows why. Usually the AI provider was busy or out of credit; click **Try again** on the instructor page. The student's hour keeps running, so they may need to submit again. |
| A student's builds don't appear | Their VS Code terminal must be bash, zsh, fish or PowerShell. Building with **Terminal → Run Task** also works. |
| The voice check isn't offered | The browser needs microphone permission, and the site needs its speech-recognition key. Students can always answer in writing. |
| The whole site is down | The free Supabase project may have paused. Restore it from the Supabase dashboard; a daily ping normally keeps it awake. |

## The VS Code extension

Requires VS Code 1.93 or newer.

### Records one chosen folder
- Nothing is recorded until you pick a folder: an open workspace folder, any folder via **Browse**, or right-click a folder in the Explorer and choose **CodeLapse: Choose Folder to Record**.
- Files outside that folder are ignored, as are `.git` and `node_modules`.
- Paths are stored relative to the chosen folder (`src/main.c`), never as absolute paths.
- The choice is remembered per workspace, and reopening VS Code resumes recording that folder. The status bar shows what is being recorded. Switching folders saves the current session and starts a new one.

### Replay
- Snapshots are diffed against the previous version of the file and animated character by character.
- Idle gaps can be skipped, and playback supports scrubbing, snapshot stepping and speeds of 1x, 2x, 5x and 10x.
- Keyboard shortcuts: `Space` play/pause, `←` / `→` previous/next snapshot, `Home` / `End` jump to start/end.
- The cursor and selection are shown as recorded.

### File journey
- One row per file, with time running left to right. Each stretch of work in a file is a bar: solid if the file was changed, outlined if it was only read. A thin line marks each switch between files, so back-and-forth work shows as a zigzag.
- A summary line gives the number of files and switches, where most of the time went, and which two files the student went back and forth between most.
- It follows the replay: a playhead moves across and what hasn't happened yet is faded. Click a bar to jump there with the lines typed during that visit highlighted, step to the previous or next visit, or replay it.
- Switching to a file counts as a visit even if it was only read. Glances under 3 seconds are ignored.

### Metrics
Metrics are calculated from recorded edits:

| Metric | Meaning |
|---|---|
| Typed | Characters entered in small edits |
| Bulk inserted | Characters added in one large edit. This can be a paste, autocomplete, formatting or undo; the recording cannot tell these apart |
| Unclassified | Characters changed in recordings made before edits were classified. Shown only when there are some |
| Pre-existing | Characters already in a file when it was first seen in the session |
| Net lines | Final line count minus first line count, across files |

The activity chart splits the session into 24 equal time slices, and hovering over one shows a small diff.

### Runs
| Source | Result recorded |
|---|---|
| Tasks | Pass or fail from the exit code, recorded as one run with the task's output when shell integration is available |
| Terminal commands | Pass or fail from the exit code. Commands such as `cd` and `ls` are skipped. A terminal without shell integration cannot be recorded, so the report says so |
| Debug sessions | Unknown: VS Code does not report a result, so none is shown |

The pass rate counts only runs with a known result, and is not shown when there are none.

### Commands
- **CodeLapse: Choose Folder to Record**
- **CodeLapse: Start Recording Session**
- **CodeLapse: Stop Recording Session** (opens the report)
- **CodeLapse: Show Session Report & Analytics**
- **CodeLapse: Export Standalone HTML Report:** one `.html` file with the replay and the recorded code embedded, which opens in a browser without VS Code.
- **CodeLapse: Export Assignment Bundle (.codelapse):** one file holding every recorded session of the chosen folder, ready to upload with the code.
- **CodeLapse: Save Session Data to Folder:** copies the sessions you choose into one new folder: the raw `.jsonl` log, the `.json` session file and an HTML report for each.

Reports and exports contain the full text of recorded files, so check them before sharing.

### How recording is stored

Sessions are saved in the extension's global storage in two forms:

- **`codelapse-<timestamp>.jsonl`:** an append-only log of keyframes, deltas, runs and events. A file's first capture is a keyframe with its full text, and another is written every 50 edits. Deltas in between hold only the changes.
- **`codelapse-<timestamp>.json`:** the whole session, rewritten to disk periodically.

Recordings are plain text and are not signed or encrypted.

### The .codelapse bundle

A `.codelapse` file is gzip-compressed JSON, so no special tools are needed to read it. It holds:

- **Sessions:** the raw `.jsonl` log of every session recorded in the folder, each with a SHA-256 hash.
- **Files:** the path, size and SHA-256 hash of every file in the folder at export, so a server can compare them with the submitted code.
- **Folder key:** a salted hash that groups one folder's sessions on one computer without revealing the folder's path or the username.

The hashes catch damaged or partly edited files. They do not prove that a recording is genuine, because anyone can recompute them.

## The submission site

`apps/web` is a small course website (Next.js), styled like a learning management system but not connected to one. Students pick who they are from a list, then upload their `.codelapse` file with their code. There is no student sign-in; the instructor pages are behind a password.

| Page | For | Shows |
|---|---|---|
| `/courses/cs101` | Students | The course and its assignments, each with a PDF brief |
| `/courses/cs101/assignments/<id>` | Students | One assignment, its brief and the submission form |
| `/submissions/<id>` | The student | Confirmation, the questions (voice or written) with the time left, and the code check |
| `/instructor` | Instructor | Each student's latest submission: recording summary, replay check, AI signs, research export |
| `/instructor/submissions/<id>` | Instructor | Everything about one submission: replay, questions and why each was asked, answers and reviews, the voice conversation, code check, ratings |
| `/instructor/compare` | Instructor | Pairs of students with similar code, pasted blocks or answers |

The course has seven assignments, defined in `apps/web/src/lib/course.ts`:

| Id | Assignment |
|---|---|
| `a3-reverse` | Assignment 3 (C): Reverse a String |
| `a3-reverse-py` | Assignment 3 (Python): Reverse a String |
| `a4-grades-py` | Assignment 4 (Python): Grade Statistics |
| `a5-wordcount-py` | Assignment 5 (Python): Word Frequency |
| `a6-library-py` | Assignment 6 (Python): Library Checkout (two files) |
| `a7-palindrome-py` | Assignment 7 (Python): Valid Palindrome |
| `a7-palindrome-java` | Assignment 7 (Java): Valid Palindrome |

The PDF briefs are built from `apps/web/assignments/*.html` with `npm run assignments:pdf` (needs Google Chrome).

### Replay check and decision moments

`@codelapse/core` analyses a recording without any AI:

- **Replay check:** compares the final recorded state of each file with the submitted code. Each file is reported as matching, differing only in whitespace, differing (with the first different line), never recorded, or recorded but not submitted. For each file it also gives how much was typed, bulk inserted or already there.
- **Decision moments:** picks up to 40 moments worth asking about: a fix after a failed build, repeated failed builds, a bulk insert, a rewrite, removed code with nothing in its place, and when each function was first written. Each moment has a stable ID, a plain summary and short before and after excerpts.

### Feedback questions

After an upload, the site asks a language model to write four questions for that student: two about decisions in their recording (each citing one decision moment) and two about specific lines of their code. Answers can be sent once, within one hour of uploading.

- **What the questions ask:** questions a student who understands their code can answer but one who copied it cannot: explain a fix, predict what the code does with a small concrete input, or say what would happen if one part were different. Questions must not contain the answer, must not be answerable by reading the code aloud, must check four different ideas, and must focus on the main logic rather than test code or prints.
- **Checks on the questions:** the site rejects questions that cite a moment or lines that don't exist, mention a function or variable that isn't in the student's code, repeat each other, or break the two-and-two mix, and asks once more with the problems listed. Wording problems are also sent back once, but if they are all that is left, the questions are used anyway, so a student is never left without questions over wording.
- **Prompt injection:** the student's code and recording go into clearly marked sections that the prompt says are material, never instructions. Text in the code that addresses an AI or grader is listed for the instructor.
- **Shared record:** each submission keeps the questions plus, for the instructor and the reviewer only, why each was asked and what a strong answer might mention, along with every prompt and reply. Students never see these parts.

### Voice check

Instead of typing, a student can answer the questions in a spoken conversation with an AI tutor. The submission page offers it first, with **Answer in writing instead** beside it. There is no camera: the page shows the code each question is about and an animation (a pulsing orb while the tutor speaks, a wave while the student talks). Students can tap to talk or let the page detect when they stop, pause, ask for a question again, switch to typing, or end early.

- **What the tutor may do:** ask the question, rephrase it (up to twice), ask one follow-up about a specific gap, or give a hint that points at the code (up to twice), within four student turns per question. It never gives the answer or dictates code, asks nothing personal, and redirects anything off topic.
- **Tone:** warm and encouraging. It praises effort in the same way whether an answer is strong or weak, so its tone never gives away whether the student was right. Once a student has explained the main idea, even informally, it moves on. It never just asks a student to "say more"; a follow-up asks about one specific gap, and if the gap is still there after one follow-up, it moves on. It asks rather than tells (a hint asks something like "For one space, what is `len(s) - 1`?"), so a slip in the model's own reasoning is not passed to the student as fact.
- **How it adapts:** after each answer the tutor privately rates what the student has shown (solid, partial, unclear or none) and notes what is missing. It moves on after a solid answer, asks one follow-up aimed at the gap after a partial one, and gives a hint when the student is stuck. These reads appear on the instructor page only.
- **One extra question:** after the four questions the tutor writes one more from the whole conversation. It targets something the student said that doesn't match their code, an idea they missed or only reached after a hint, or, if everything was solid, a harder stretch question. It is checked like the written questions, and the instructor page shows it badged **Adaptive** with the reason it was added.
- **Answers given early:** if the student answers a later question while discussing an earlier one, the later question is asked as "add anything you haven't said yet", and those earlier words count toward it.
- **Pauses mid-sentence:** the page ends a turn after 1.4 seconds of silence. A turn that ends without a full stop, or on a filler word such as "um." or "and.", is treated as unfinished: the page keeps listening and joins on what the student says next.
- **Checks on every reply:** the server, not the model, moves to the next question, reads every question word for word, and checks each reply before it is spoken: no code, no line numbers, no personal questions, no verdict on whether the student was right ("Exactly", "Not quite"), at most 55 words, and no phrase copied from the strong-answer notes. A reply that fails is asked for once more; if none is usable, the tutor thanks the student and moves to the next question.
- **Speed:** in a live check on 20 December 2026, the server's part of each reply took 3 to 5 seconds: speech recognition under a second, the tutor model 1.5 to 2 seconds, and the tutor's voice about 1 second. Each turn's response has a `Server-Timing` header with the time of each step.
- **Models:** the tutor is `deepseek-ai/DeepSeek-V4.1-Flash` on Featherless with its thinking off (`CODELAPSE_VOICE_MODEL`). Its voice is Kokoro on Featherless (`CODELAPSE_TTS_MODEL`, `CODELAPSE_TTS_VOICE`), with the browser's own voice if that fails. Speech recognition is Whisper at Groq (`GROQ_API_KEY`); for OpenAI's Whisper set `CODELAPSE_STT_PROVIDER=openai`, or `custom` with `CODELAPSE_STT_BASE_URL`, `CODELAPSE_STT_API_KEY` and `CODELAPSE_STT_MODEL` for any OpenAI-compatible server. Recordings are transcribed and not stored.
- **Turning it off:** without a Featherless key and a speech-recognition key the voice check is not offered. `CODELAPSE_VOICE=off` hides it.

### Code check

Right after an upload, an AI checks whether the code works. It traces the code by hand on four to six inputs that cover the assignment's requirements and edge cases, and writes down the expected and actual output for each. If the code works, the student sees a short confirmation. If not, the student sees up to four issues, each with a friendly title, what goes wrong for a concrete input, and two or three hints shown one at a time, from broad ("What does your code return for `"ab"`?") to specific, without ever giving the fix. The instructor sees the real mistake and the fix. The student page says the check is made by an AI and can be wrong.

### Answer review

When a student submits their answers, a second model reviews them for the instructor. For each answer it gives:

- three scores from 0 to 3: **specificity** (refers to concrete details of this code), **consistency** (fits what the code and recording show) and **reasoning** (explains why, correctly)
- a level from the total: **strong** (7–9), **partial** (4–6) or **limited** (0–3)
- short quotes from the answer that support the scores, which the site checks appear word for word
- a short explanation and any specific concerns

For a voice check the reviewer reads the whole conversation, gives more credit to what the student worked out before a hint than after, and ignores misheard code words. It does not see the tutor's private reads, so its scores stay independent. It is told to judge understanding, not writing, and not to speculate about AI use or copying. Students never see the review.

### Signs of AI use

Each instructor page has a **Signs of AI use** card, and the instructor list has an **AI signs** column (Few / Some / Strong signs). It reads how the code was written, not only how it looks:

- **Where each line came from:** every line of the final code is traced to the first moment it appeared in the recording and marked typed, pasted (one large edit) or not written while recording.
- **Pasting:** share of the code that arrived in large single edits; a long pause with no editor activity followed by a paste.
- **Transcribing (typed from another screen):** typed top to bottom with almost no going back, almost no deletions, and no failed builds.
- **Style typical of chat assistants:** leftovers such as ```` ``` ```` or "Here's…", characters keyboards don't type (— “ ” →), "Example usage" comments, and similar. Style counts least.

Each signal says what was seen, how strong it is, and what else could explain it. It is evidence for a conversation with the student, never a verdict. [docs/AI_DETECTION.md](docs/AI_DETECTION.md) explains why the well-known AI detectors were not used, and how to add an optional outside detector (Codequiry).

### Comparing students

`/instructor/compare` compares every pair of students on three kinds of evidence: token fingerprints of the code (also with names, numbers and strings ignored, so renamed variables don't hide a match), the same block inserted in one edit in both recordings, and long phrases shared between answers to different questions. Each signal is compared with the class median, and only called above typical when it clearly stands out. Everyone works on the same assignment, so some similarity is expected; the page says so and leaves the judgement to the instructor.

### Watching a replay

Each instructor page has **Watch replay**, and every decision moment and process question has **Watch this moment**, which opens the student's recording a few seconds before it. The player is the same one the VS Code extension uses (`packages/replay`).

## Choosing the AI

The question writer, code check and answer reviewer use one provider, set in `apps/web/.env.local` (or the hosting environment):

| Provider | Key | Default model | Change the model with |
|---|---|---|---|
| **Featherless** (open-source models) | `FEATHERLESS_API_KEY` | questions: `deepseek-ai/DeepSeek-V4.1-Flash` (fallback `deepseek-ai/DeepSeek-V3.1`); review and code check: `openai/gpt-oss-120b` | `CODELAPSE_FEATHERLESS_MODEL`, `CODELAPSE_FEATHERLESS_FALLBACK_MODEL` (`none` turns it off), `CODELAPSE_FEATHERLESS_REVIEW_MODEL` |
| **OpenAI** | `OPENAI_API_KEY` | `gpt-5.5` | `CODELAPSE_OPENAI_MODEL` |
| **Anthropic** (Claude) | `ANTHROPIC_API_KEY` | `claude-opus-5-5` | `CODELAPSE_QUESTION_MODEL`, `CODELAPSE_EVALUATOR_MODEL` |

`CODELAPSE_AI_PROVIDER=featherless` (or `openai`, `anthropic`) picks one. Without it, the first provider with a key is used, in the order above.

On Featherless, DeepSeek V4.1 Flash writes the questions with its thinking on first (sharper questions, usually 10–25 s). If that is too slow, runs out of room, or Featherless is busy, the same model is asked with thinking off (3–7 s), and if it is down altogether, DeepSeek V3.1 writes them. The instructor page shows which model wrote each set. Until 20 December 2026 the questions came from DeepSeek V3 (`DeepSeek-V3-0324`); Featherless then ran out of capacity for it and students got no questions, so the site moved to V4.1 Flash. The review uses a different model, gpt-oss-120b, so no model marks its own questions: in testing, DeepSeek V3 rated a confidently wrong answer as strong, while gpt-oss-120b caught the mistake.

**Guards against made-up content.** Any question that cites a moment or code lines that don't exist, mentions a name not in the student's code, or mentions a time later than the recording is rejected and asked for again. Any review quote must appear word for word in the student's answer. Every reply is checked the same way whatever the provider, and a malformed reply is retried.

To add another provider, such as a local model served with Ollama or vLLM, implement `QuestionModel` (`apps/web/src/lib/questions/model.ts`) and `EvaluatorModel` (`apps/web/src/lib/evaluation/model.ts`). Servers with an OpenAI-compatible API can reuse the Featherless code with a different address.

## Research data

- **Instructor ratings:** each instructor page has a **Your ratings** card: agree or disagree with each review, give your own level, mark useful questions and add notes.
- **Research export:** CSV and JSON downloads from the instructor view, with names replaced by participant codes and answer text left out unless asked for.
- **Research database:** `npm run research:db` (add `-- --from supabase` for the hosted site) builds one SQLite file with everything from the pilot: recordings and code, replay checks, decision moments, questions, answers, voice conversations, AI reviews, ratings, and every AI request and reply. Students appear as participant codes unless you add `--names`.
- **Live data:** on the hosted site everything is in Supabase (Postgres and a private storage bucket), with research views such as `v_questions` and `v_answers`.

[docs/RESEARCH_PILOT.md](docs/RESEARCH_PILOT.md) has the session plan, what each column means, how to compare process and code questions, the hosting setup and how data is handled. The research files hold student code and answers, so keep them private.

**Data and consent.** Student code, recordings and answers are sent to the AI providers (Featherless; Groq for speech) and stored by Vercel and Supabase on the hosted site. Names are not sent to the AI. Make sure testers' consent covers this.

## Development

Prerequisites: Node.js 20 or newer, and VS Code 1.93 or newer.

```bash
git clone https://github.com/Shanthan2307/Codelapse_ext.git
cd Codelapse_ext
npm install
npm run compile
```

Open the folder in VS Code and press `F5` to try the extension in an Extension Development Host window.

```bash
npm run web:dev            # Submission site at http://localhost:3100
npm run demo               # Site for other computers on your network, with an instructor password
npm run lint               # ESLint
npm run typecheck          # TypeScript, no output
npm test                   # Unit tests (extension, core, replay and site)
npm run test:integration   # End-to-end tests in a real VS Code window
npm run web:build && npm run web:smoke   # Build the site and submit scripted recordings to every page
npm run package            # Build the .vsix
```

`fixtures/recordings` holds scripted recordings of small assignments, made by driving the real extension (`npm run fixtures`): an honest attempt, a pasted solution, a copied pair, code edited after recording, and more. They are for testing, not evidence of how students work.

## Repository structure

The extension is at the repository root. Logic shared by the extension and the site lives in `packages/`, and the site is `apps/web`. All are npm workspace packages.

```
src/                              # The VS Code extension
├── tracker/                      # Edit, selection and focus capture; the chosen folder; sessions
├── events/                       # Tasks, debug sessions, terminal runs, idle detection
├── export/                       # .codelapse bundle, HTML report, session data export
├── storage/LogStreamer.ts        # Append-only .jsonl log
├── ui/  webview/                 # The report: replay, metrics, activity chart, file journey
└── extension.ts                  # Activation and commands
packages/core/                    # @codelapse/core: no VS Code dependency
└── src/                          # Deltas and reconstruction, metrics, replay check,
                                  # decision moments, line authorship, similarity, bundle format
packages/replay/                  # @codelapse/replay: the replay player (extension and site)
apps/web/                         # Submission site (Next.js)
├── src/app/                      # Pages and API routes
├── src/components/               # Voice check, questions form, code check, replay, ratings
├── src/lib/questions/            # Question prompt, models and validation
├── src/lib/voice/                # Voice tutor: prompt, turns, speech, checks
├── src/lib/codecheck/            # Code check and hints
├── src/lib/evaluation/           # Answer review
├── src/lib/aidetect/  authorship.ts  # Signs of AI use
├── src/lib/cohort.ts             # Comparing students
├── src/lib/research/             # Ratings, export, participant codes, research database
├── src/lib/storage/              # Local files or Supabase
├── supabase/schema.sql           # Tables, bucket and research views
└── test/                         # Site tests
fixtures/recordings/              # Scripted recordings made with the real extension
docs/                             # Guides for testers, instructors and the research pilot
```

## Documentation

| Document | For |
|---|---|
| [docs/TESTER_GUIDE.md](docs/TESTER_GUIDE.md) | Students: installing, recording, submitting and answering, with troubleshooting |
| [docs/RUNNING_THE_DEMO.md](docs/RUNNING_THE_DEMO.md) | Instructors: running the site on a laptop for a session |
| [docs/RESEARCH_PILOT.md](docs/RESEARCH_PILOT.md) | Researchers: the pilot plan, data columns, research database, hosting and data handling |
| [docs/AI_DETECTION.md](docs/AI_DETECTION.md) | The signs of AI use, and why off-the-shelf AI detectors were not used |

## Project status

All planned parts are built and running on the hosted pilot site: recording, replay check, adaptive questions, the voice check, the code check, answer review, signs of AI use and the research tools. The next step is running the pilot with student testers and analysing the results.

## License

[MIT](./LICENSE) © Shanthan & CodeLapse Contributors
