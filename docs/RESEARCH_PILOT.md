# Research pilot protocol

A plan for running CodeLapse with the five student testers on Assignment 3 (Reverse a String), and for reading the results afterwards.

## What the pilot is for

CodeLapse asks each student four short questions about their own submission: two about decisions in their recording (**process questions**) and two about specific lines of their code (**code questions**). A second AI reviews the answers. The pilot looks at two questions:

1. **Do process questions separate understanding better than code questions?** If they do, a student who understands their work should do clearly better than one who doesn't on process questions, more than on code questions.
2. **Does the AI reviewer agree with the instructor?** The instructor rates every review. How often they agree, and in which direction they disagree, tells us whether the reviewer can be trusted.

Five students is a small number. Treat the results as a check that the method works and as a source of examples, not as proof.

## Roles

- **Instructor:** runs the site, watches the session, rates every review afterwards and exports the data.
- **Students:** do the assignment in VS Code with CodeLapse, submit, and answer the four questions.
- **Observer (optional):** notes questions students ask and anything that confuses them.

## Before the session

- **Consent.** Record each student's consent outside CodeLapse (a signed form or an email). The site has no consent step. Students agreed to their code being sent to Claude (Anthropic). The site now uses Featherless by default, a different company, so ask them to agree to that provider too, and name it in the consent text.
- **Tell students what is collected:** typing in the chosen folder, builds run as Tasks or in the terminal, switches between files, the uploaded code, the recording and their four answers. Not collected: other folders, absolute file paths, anything outside VS Code.
- **Set up** as in [RUNNING_THE_DEMO.md](RUNNING_THE_DEMO.md): build the `.vsix`, check that `apps/web/.env.local` holds an API key with credit, and edit the five names in `apps/web/src/lib/course.ts`.
- **Start from empty data.** Run `npm run demo:reset` (it moves old submissions into an archive folder, it never deletes them), then `npm run demo`.
- **Do a dry run yourself** with one of the scripted recordings in `fixtures/recordings`, so you know questions are being generated. Reset again afterwards.

## Session script (about 75 minutes)

| Time | Step |
|---|---|
| 0–10 min | Welcome and consent check. Students install the `.vsix` and set **CodeLapse: Submission Url** to the address `npm run demo` printed. |
| 10–15 min | Students create an empty folder and choose it in CodeLapse (status bar). Check every status bar says it is recording that folder. |
| 15–50 min | Students write `reverse.c` and build with `gcc` in the terminal as they normally would. Don't help with the code. Answer only questions about the tools. |
| 50–55 min | Students run **CodeLapse: Export Assignment Bundle**, open the submission page and upload the `.codelapse` file with `reverse.c`. |
| 55–70 min | Students answer the four questions. They have one hour from uploading; most need 10–20 minutes. |
| 70–75 min | Short debrief: which questions felt fair, which were confusing. The observer writes this down. |

The one-hour answer window starts when a student uploads, not when they open the questions. If questions take long to appear, note it.

## After the session

1. **Rate every review.** On each student's instructor page, for every answer: say whether you agree with the reviewer's level (**agree**, **too high** or **too low**), give your own level (strong, partial or limited), and add a note if useful. Mark whether each question was useful, and tick **follow up** for any student you want to talk to. Rate before looking at other students, so the comparison stays independent.
2. **Export the data** (instructor-only):
   - `/api/research/export?assignment=a3-reverse&table=answers` — one row per answered question (CSV).
   - `/api/research/export?assignment=a3-reverse&table=submissions` — one row per student (CSV).
   - Add `&format=json` for both tables in one file. Add `&includeText=1` only if you need the answer text itself; it is left out by default.
3. **Fill in the two tables below.**

### Columns: answers table

| Column | Meaning |
|---|---|
| `participant` | Participant code, `P` plus 8 hex digits. Stable within one pilot. |
| `question` | `q1`–`q4`, or `a1` for the extra question a voice check adds |
| `question_type` | `process` or `code` |
| `concept` | The programming idea the question checks |
| `cites_moment_kind` | For process questions, what happened in the recording (for example `fix-after-failed-run`) |
| `question_origin` | `planned` (one of the four written after upload) or `adaptive` (added by the voice tutor from the student's answers) |
| `adaptive_focus` | For adaptive questions, why it was added: `gap`, `inconsistency` or `stretch` |
| `answer_mode` | `written` or `voice` |
| `tutor_hints`, `tutor_follow_ups`, `tutor_probes` | Voice answers only: how many hints, follow-ups and harder questions the tutor used on this question (from prompt version `tutor-v5` on, the tutor asks no harder questions and at most one follow-up, so `tutor_probes` is 0) |
| `tutor_best_read` | Voice answers only: the strongest of the tutor's private reads of the answers (`solid`, `partial`, `unclear`, `none`) |
| `generator_model`, `generator_prompt` | Which model and prompt version wrote the question (the tutor's, for adaptive questions). Questions came from `deepseek-ai/DeepSeek-V3-0324` until 2026-12-20, then from `deepseek-ai/DeepSeek-V4.1-Flash`; `… (thinking off)` or `deepseek-ai/DeepSeek-V3.1` mark a fallback used when that model was unavailable |
| `minutes_to_answers` | Minutes from uploading to submitting the answers |
| `answer_chars`, `answer_words` | Length of the answer |
| `answer_text` | Only with `includeText=1` |
| `evaluator_model`, `evaluator_prompt` | Which model and prompt version reviewed the answer |
| `addresses_question` | Whether the reviewer thought the answer answered the question |
| `score_specificity`, `score_consistency`, `score_reasoning` | The reviewer's 0–3 scores |
| `score_total` | Their sum, 0–9 |
| `evaluator_level` | `strong` (7–9), `partial` (4–6) or `limited` (0–3) |
| `evaluator_concerns` | How many concerns the reviewer raised |
| `instructor_agreement` | `agree`, `too-high`, `too-low`, or empty if not rated |
| `instructor_level` | Your own level for the answer |
| `instructor_question_useful` | Whether you marked the question useful |

### Columns: submissions table

| Column | Meaning |
|---|---|
| `participant` | Participant code |
| `answered`, `minutes_to_answers` | Whether and how fast the student answered |
| `questions_status`, `evaluation_status` | Whether questions and the review were produced (`ready`, `failed`, …) |
| `session_count`, `recorded_minutes` | How much was recorded |
| `typed_chars`, `bulk_inserted_chars`, `pre_existing_chars` | Typed text, text added in large single edits (paste, autocomplete, formatting or undo), and text already in files |
| `runs_passed`, `runs_failed`, `runs_unknown` | Builds and runs by result |
| `replay_verdict`, `replay_files_differing` | Whether the recording ends at the submitted code |
| `moments_*` | How many decision moments of each kind were found |
| `review_strong`, `review_partial`, `review_limited` | The reviewer's levels across the four answers |
| `instructor_follow_up` | Whether you ticked follow up |
| `ai_signs_level` | Signs of AI use from the recording: `low`, `some` or `high` (`none` if the recording could not be read) |
| `ai_signs_points` | Sum of signal weights (weak 1, moderate 3, strong 6); for sorting, not a probability |
| `ai_signals` | The signals found, as `kind:strength` separated by `;` |
| `lines_typed`, `lines_pasted`, `lines_outside` | Lines of the final code by where they first appeared in the recording |
| `external_ai_probability` | Codequiry's average AI probability (0–100), when that detector is set up |

### Table 1: process vs code questions

Use your own level (`instructor_level`) as the measure of understanding. Count answers per cell:

| | Strong | Partial | Limited |
|---|---|---|---|
| Process questions | | | |
| Code questions | | | |

Then compare students: for each participant, write their process-question levels next to their code-question levels. If process questions separate students better, students you consider weaker should drop more on process questions than on code questions.

### Table 2: reviewer vs instructor

Count rated answers by `evaluator_level` (rows) and `instructor_level` (columns):

| Reviewer \ You | Strong | Partial | Limited |
|---|---|---|---|
| Strong | | | |
| Partial | | | |
| Limited | | | |

Agreement is the diagonal divided by the total. Also count `instructor_agreement`: many `too-high` ratings mean the reviewer is generous; many `too-low` ratings mean it is harsh. Read the notes on every disagreement: they are more useful than the numbers at this size.

## The research database

The site keeps each submission as files in `apps/web/data/submissions/<id>/`. For analysis, one command gathers all of it into a single SQLite database file:

```bash
npm run research:db
```

This writes `research/codelapse-research-<date>.sqlite` (git ignores `research/`). Open it with [DB Browser for SQLite](https://sqlitebrowser.org), Python (`sqlite3`, pandas), R (`RSQLite`) or the `sqlite3` command. Rebuild it any time; it is a snapshot and never changes the site's data.

| Option | Effect |
|---|---|
| `--out <file>` | Write somewhere else. |
| `--include-archives` | Also read earlier runs kept by `npm run demo:reset` (`apps/web/data-archive-*`). Each submission records which run it came from. |
| `--names` | Include student names. Without it, students appear only as participant codes, the same ones as in the CSV export. |

Example: `npm run research:db -- --include-archives --out research/pilot.sqlite`

The file holds students' code and answers even without names, so keep it private and share it only as your consent terms allow.

### Tables

Times are ISO 8601 (UTC) unless the column ends in `_ms`. Every table except `meta`, `assignments` and `participants` is keyed by `submission_id`.

| Table | One row per | Columns |
|---|---|---|
| `meta` | setting | `key`, `value`: `schema_version`, `created_at`, `source_runs`, `salt_source` (where the participant-code salt came from; never the salt), `includes_names`, `app_version`, `participant_ids` (how codes are made) |
| `assignments` | assignment | `id`, `course_id`, `title`, `language` (`c` or `python`), `description`, `points`, `due_at` |
| `participants` | student | `participant_id` (P + 8 hex digits), `name` (only with `--names`, otherwise empty) |
| `submissions` | submission | `submission_id`, `participant_id`, `assignment_id`, `submitted_at`, `questions_close_at`, `source_run` (`current` or the archive folder), `replay_verdict` (`consistent`/`inconsistent`), `session_count`, `recorded_ms`, `typed_chars`, `bulk_inserted_chars`, `pre_existing_chars`, `runs_passed`, `runs_failed`, `runs_unknown`, `extension_version`, `bundle_sha256` |
| `recordings` | submission | `submission_id`, `bundle`: the uploaded `.codelapse` file itself, so nothing is lost |
| `files` | submitted file | `submission_id`, `name`, `recorded_path` (its path in the recording), `size`, `sha256`, `content` (the code) |
| `replay_checks` | file checked | `submission_id`, `path`, `status` (`match`, `whitespace-only`, `differs`, `not-recorded`, `not-submitted`), `reason`, `typed_chars`, `bulk_inserted_chars`, `pre_existing_chars` |
| `sessions` | recorded session | `submission_id`, `session_id`, `started_at`, `ended_at`, `snapshots`, `runs` |
| `runs` | build or run | `submission_id`, `session_id`, `at_ms` (time into the session), `command`, `success` (1, 0, or empty when unknown), `duration_ms`, `output` |
| `moments` | decision moment | `submission_id`, `moment_id`, `kind`, `session_id`, `at_ms`, `file`, `function_name`, `summary`, `before`, `after` (code excerpts), `score` |
| `question_sets` | submission with questions | `submission_id`, `status` (`pending`/`ready`/`failed`), `error`, `provider`, `model`, `prompt_version`, `started_at`, `finished_at`, `notes_for_instructor` |
| `questions` | question | `submission_id`, `question_id`, `position` (1–4, then 5 for an adaptive question), `type` (`process`/`code`), `concept`, `text`, `moment_id` (process questions), `code_file`, `code_start`, `code_end` (code questions), `rationale` and `strong_answer_points` (JSON list) from the question writer, `generator_provider`, `generator_model`, `prompt_version`, `origin` (`planned`/`adaptive`), `adaptive_focus` (`gap`/`inconsistency`/`stretch`) |
| `answers` | answer | `submission_id`, `question_id`, `text`, `chars`, `words`, `submitted_at`, `mode` (`written`/`voice`) |
| `voice_turns` | line of a voice check | `submission_id`, `question_id`, `position`, `role` (`tutor`/`student`), `kind` (`ask`, `follow_up`, `probe`, `clarify`, `hint`, `next`, `close`), `text`, and on tutor lines the tutor's private read of what the student has shown on that question so far: `understanding` (`solid`/`partial`/`unclear`/`none`), `gap` (what was missing), `covers` (JSON list of later questions the student already answered) |
| `review_summaries` | reviewed submission | `submission_id`, `status`, `summary`, `notes`, `error`, `strong`, `partial`, `limited` (answer counts) |
| `reviews` | reviewed answer | `submission_id`, `question_id`, `addresses_question` (1/0), `specificity`, `consistency`, `reasoning` (0–3 each), `total` (0–9), `level` (`strong`/`partial`/`limited`), `evidence_quotes` and `concerns` (JSON lists), `explanation`, `reviewer_provider`, `reviewer_model`, `prompt_version` |
| `instructor_ratings` | rated question | `submission_id`, `question_id`, `agreement` (`agree`/`too-high`/`too-low`), `own_level`, `answer_note`, `question_useful` (1, 0 or empty), `question_note` |
| `instructor_overall` | rated submission | `submission_id`, `note`, `follow_up` (1/0), `updated_at` |
| `code_checks` | checked submission | `submission_id`, `status`, `works` (reviewer's verdict), `issue_count`, `error_count`, `provider`, `model`, `prompt_version`, `summary`, `notes`, `traces` (JSON inputs traced by hand) |
| `code_issues` | problem found in the code | `submission_id`, `issue_id`, `severity`, `concept`, `title`, `code_file`/`code_start`/`code_end`, `what_happens`, `hints` (JSON), `explanation` (instructor only), `hint_count`, `hints_opened`, `hint_opened_at` (JSON), `reflection` (what the student wrote), `reflection_words`, `reflection_at` |
| `ai_calls` | AI request | `submission_id`, `role` (`questions`/`review`/`code-check`, and for voice checks `tutor`/`adaptive`), `attempt`, `at`, `provider`, `model`, `system_prompt`, `user_prompt`, `output` (JSON reply), `validation_errors` (JSON list), `input_tokens`, `output_tokens`: the dataset for comparing or fine-tuning models |
| `injection_signals` | flagged line | `submission_id`, `source` (`code`/`answers`), `file`, `line`, `text`: text that addressed an AI or grader |

### Views

| View | Shows |
|---|---|
| `v_answer_reviews` | Each question with its answer, the review's scores and level, and your rating, side by side. |
| `v_process_vs_code` | For process and code questions: reviewed answers, average total score, strong/partial/limited counts, and how many you marked useful (Table 1 above). |
| `v_reviewer_agreement` | Review level against your own level and agreement, with counts (Table 2 above). |

For example, `SELECT * FROM v_process_vs_code;` answers the first research question directly.

## Hosting on Vercel with Supabase

`npm run demo` serves the site from the instructor's laptop, which only works while the laptop is on and only on networks that let devices reach each other. For a link that works anywhere, host the site on **Vercel** and keep all data in **Supabase**: Postgres holds every submission and record, and a private Storage bucket holds the recordings and code. The instructor view on Vercel reads Supabase directly, so it always shows everything; nothing needs syncing.

The pilot's hosted site is **https://codelapse-pilot.vercel.app** (Vercel project `codelapse-pilot`, Supabase project `codelapse-pilot`, ref `busdnmcstrtjgnftypbf`, US East).

The site picks its storage from `CODELAPSE_STORAGE`: `supabase` on Vercel, unset (the local `apps/web/data` folder) for `npm run demo`, development and tests.

### One-time setup

1. **Supabase**: create a project. In the SQL editor, run `apps/web/supabase/schema.sql`. It creates the tables, the private `codelapse` bucket and the research views; running it again is safe. In **Project Settings → API keys**, copy the project URL and a **secret** key (or the legacy `service_role` key). The secret key bypasses all access rules: keep it on the server only and never share it.
2. **Earlier pilot data**: put `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in `apps/web/.env.local`, then run `npm run data:migrate` (add `-- --include-archives` for earlier runs). It copies every local submission and the research salt, so participant codes stay the same; running it again skips what is already there.
3. **Vercel**: import the repository and set **Root Directory** to `apps/web`, with "Include files outside the root directory" on (the site uses `packages/core` and `packages/replay`). Add these environment variables:

| Variable | Value |
| --- | --- |
| `CODELAPSE_STORAGE` | `supabase` |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | from step 1 |
| `CODELAPSE_INSTRUCTOR_PASSWORD` | the instructor password (e.g. the one in `apps/web/.env.local`) |
| `CODELAPSE_AI_PROVIDER` and its key (`FEATHERLESS_API_KEY`, `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`) | as for `npm run demo` |
| `GROQ_API_KEY` (or another `CODELAPSE_STT_*` setting) | for the voice check; see **Voice check** in the README |

   Do not set `CODELAPSE_RESEARCH_SALT` there: the salt lives in Supabase's `settings` table, where the research views use it too.
4. Give testers `https://<your-project>.vercel.app/courses/cs101/assignments/<id>`, where `<id>` is `a3-reverse` (C), `a3-reverse-py`, `a4-grades-py`, `a5-wordcount-py` (basic Python, one file) or `a6-library-py` (medium Python, two files: `library.py` and `main.py`). The instructor view is `/instructor`.

### How it works on a hosted site

- **Uploads**: Vercel accepts requests up to about 4.5 MB, so the browser sends the recording and code straight to the Supabase bucket with one-off signed links (`POST /api/uploads`), then submits only their names. Files may be up to 25 MB, as before.
- **AI steps** (questions, code check, answer review) run after the reply, within Vercel's 300-second limit. Each AI request gives up after 2 minutes. A step still "preparing" after 10 minutes is shown as failed, with the usual **Try again** button.

### Research data online

The Supabase **Table Editor** and **SQL Editor** show the live data. Raw tables: `submissions`, `submission_docs` (one row per submission and record: questions, answers, voice, evaluation, code_check, hint_progress, feedback) and `settings`. Views with the same columns as the research database: `v_submissions` (with participant codes), `v_questions`, `v_answers`, `v_reviews`, `v_review_summaries`, `v_code_checks`, `v_code_issues`, `v_instructor_ratings` and `v_answer_reviews`. `v_questions` lists a voice check's extra question after the four planned ones, with `origin` and `adaptive_focus`; run `schema.sql` again after updating the site so it does. The voice-check turns (`voice_turns`) are only in the SQLite file below. The public (anon) key can read none of it.

For a SQLite file of everything, run `npm run research:db -- --from supabase`. To keep a full local copy, run `npm run data:pull -- --out <folder>`; that folder holds student code and answers, so keep it private.

### Before testers use it

- Free Supabase projects pause after a week with no activity, which takes the whole site down. A daily Vercel Cron job (`apps/web/vercel.json`) calls `/api/keepalive`, which reads the database once to keep it awake. Set `CRON_SECRET` in Vercel so only the cron job can call it. If the project pauses anyway, restore it from the Supabase dashboard.
- Student code, recordings and answers are now stored by Vercel and Supabase (and still sent to the AI provider). Make sure testers' consent covers this.

## Data handling

- **Where data lives:** everything is in `apps/web/data` on the machine running the site (or `CODELAPSE_DATA_DIR`): the uploaded code, recordings, questions, answers, reviews and your ratings. Git ignores this folder.
- **Pseudonymisation:** exports use participant codes made from a salted hash of each student id. The salt is `CODELAPSE_RESEARCH_SALT` if set, otherwise a random value saved in `research-salt.txt` in the data folder on the first export. Anyone with that salt and the class list can recompute the codes, so keep the file private and don't share it with the exports. Exports never contain names, student ids or code; answer text only when asked for.
- **Deleting:** `npm run demo:reset` moves the data into `apps/web/data-archive-<date-time>`. Delete that folder yourself when the data is no longer needed under your consent terms.
- **Data sent to the AI provider:** to write questions and review answers, the site sends each student's code, the decision moments from their recording (short code excerpts and build output) and their answers to the configured provider (Featherless by default; see **Choosing the AI** in the README). Names are not sent. Mention the provider in your consent form.
- **Voice check:** the student's speech is sent to the speech-recognition provider (Groq by default) to be turned into text, and the tutor's lines are spoken by Featherless. The audio is not stored; the text is. Name both providers in your consent form.
- **Instructor password:** the instructor pages and the export are behind the instructor password that `npm run demo` prints. Students have no sign-in, so run the site only on a trusted network, and stop it after the session.

## Known limitations

- **Small sample.** Five students cannot show a reliable difference between question types. Look for patterns and clear examples.
- **Scripted recordings are not evidence.** The recordings in `fixtures/recordings` were made by a script for testing, not by people. Never include them in the results.
- **The timer starts at upload.** Time spent waiting for questions to appear counts against the student's hour.
- **Terminal recording needs shell integration.** Commands typed in a terminal are only recorded with bash, zsh, fish or PowerShell and VS Code shell integration on. Other terminals show as "not recorded"; the student's builds are then missing from the recording, which affects process questions about failed builds.
- **Bulk inserted is not the same as pasted.** A large single edit can also be autocomplete, formatting or undo.
- **The reviewer is not a grader.** Its levels describe the answers. Decisions about students stay with the instructor.
