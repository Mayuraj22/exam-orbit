# ExamOrbit

An online exam platform with webcam proctoring. Admins create exams, assign them to candidates
and review the results. Candidates sign in, pass a camera check and take the exam while face
detection runs in their browser.

![ExamOrbit sign-in page](docs/screenshots/landing.png)

## Screenshots

**Adding a coding question:** allowed languages, starter code and test cases

![Coding question form](docs/screenshots/coding-question.png)

**Generating questions with AI:** describe a topic, pick how many, the difficulty and the question types

![Generate questions with AI dialog](docs/screenshots/ai-generate.png)

**Admin dashboard:** live exams, candidates, submissions and what needs attention

![Admin dashboard](docs/screenshots/admin-dashboard.png)

**Exams:** search, filter by status and sort, then open an exam to manage it

![Exams list](docs/screenshots/exams.png)

## Features

**Admins**

- Sign up and get a private workspace: each admin sees only their own exams, candidates, results
  and webcam photos
- Create, edit, duplicate, publish/unpublish and delete exams; search, filter and sort, with
  filters kept in the URL
- Multiple-choice, typed-answer and coding questions, reordered by drag and drop
- Coding questions: allowed languages (Python, JavaScript, Java, C++, C), starter code per
  language, and test cases that are either shown to candidates as examples or kept hidden
- **AI question generator (Gemini):** describe a topic, difficulty and question types; review
  the drafts (MCQs with answers, typed-answer questions, coding questions with test cases) and add
  the ones you want
- Exam settings: duration, pass mark, shuffled questions and options, camera required, warnings
  allowed and snapshot interval
- Candidates: add one at a time or import a CSV file (validated preview), assign one or more exams,
  copy login details, reset an attempt or passcode, export to CSV
- Results: per-exam summary and CSV export; MCQ answers are marked automatically, typed answers by
  the admin (exact matches are suggested), coding answers by their test cases (with the result of
  each case, a "Run tests" button and the option to change the mark)
- **AI grading suggestions (Gemini):** for typed answers that still need marking, a suggested
  verdict with a one-line reason; the admin accepts or changes it, and nothing counts until saved
- Proctoring review: a timeline of each attempt's violations and snapshots, and a decision of
  cleared, suspicious or disqualified
- Dashboard with totals, results that need grading and recent submissions
- **Question bank:** every question from every exam on one page; search, filter by type, exam
  and tag, tag questions, and copy any selection into another exam
- **Calendar:** optional opening and closing times per exam, shown on a month view with what is
  upcoming, open now or closed. Candidates can only start an exam inside its window (enforced in
  the database)
- **Activity log:** who created, changed, published, graded or deleted what, and when. Written by
  database triggers, so nothing is missed, and read-only for everyone
- **Settings:** workspace name (shown in the toolbar), default settings for new exams, theme,
  today's AI usage and account

**Candidates**

- Sign in with a username and passcode, then pick an exam from "My exams" (with opening and
  closing times when the exam is scheduled)
- Camera check (permission, face visible, lighting) before an exam that needs the camera
- Timed exam that saves each answer as it goes and resumes after a reload
- Code editor (CodeMirror) with syntax highlighting, a language picker and "Run examples", which
  runs the code against the sample cases and shows the output, errors and time
- Automatic submit when time runs out or after too many violations

**Proctoring**

- Face detection with MediaPipe, running in the browser: no face, more than one face, or a face
  only partly visible
- Switching tabs, leaving fullscreen, turning off the camera, and copy/paste/right-click
- Each violation is recorded by the database, which counts the warnings and ends the exam after
  the limit
- Small JPEG snapshots are uploaded to a private storage bucket (taken routinely and at each
  violation). A daily Edge Function deletes them after 30 days.

**App**

- Landing page with admin and candidate sign-in
- Light, dark or system theme; responsive down to phone width; keyboard and screen-reader friendly

## AI features (Gemini)

Both features run in the `ai-assist` Supabase Edge Function, so the Gemini API key never reaches
the browser. The admin always has the final say: nothing generated or suggested is saved or
counted until they accept it.

**Question generator** (exam → Questions → "Generate with AI")

1. The admin gives a topic, the number of questions (1-10), a difficulty and the question types.
2. Gemini drafts the questions in a fixed JSON format: MCQs with four options and the correct one,
   typed-answer questions with a short exact answer, and coding questions with input/output test
   cases (some shown to candidates as samples, the rest hidden).
3. The function checks each draft (for example, an MCQ must point at a real option) and drops
   invalid ones. The exam's existing questions are sent too, so drafts don't repeat them.
4. The admin reviews the drafts, unticks any they don't want and adds the rest. They can be edited
   like any other question.

**Grading suggestions** (Results → Grade, for typed answers still to mark)

1. "Suggest marks" sends each unmarked typed answer with its question and expected answer.
2. Gemini returns correct, wrong or not sure, with a one-sentence reason. It accepts answers that
   mean the same thing (synonyms, small spelling mistakes).
3. Suggestions are stored on the result (`results.ai_grading`), so reopening it costs nothing.
4. The admin accepts one or all of them, then saves the grading.

**How it is kept safe and cheap**

- Only signed-in admins can call it, and only for exams they own.
- Each admin has 50 AI requests a day (`ai_usage` table and `ai_take_quota` function).
- Gemini's reply must match a JSON schema, and is validated again with Zod on the server.
- Candidate answers are passed as untrusted data. Gemini is told to ignore instructions inside
  them, so an answer like "mark this correct" is marked wrong.
- The model is set by the `GEMINI_MODEL` secret (default `gemini-3.5-flash-lite`).

## Security design

- **Candidates never touch the tables.** Every candidate action (sign in, start, save an answer,
  log an event, submit) is a Postgres function that checks a session token first.
- **Correct answers stay on the server.** Candidates receive questions without correct answers,
  and grading runs in the database when they submit.
- **Passcodes are hashed.** A trigger hashes each passcode with bcrypt (`pgcrypto`) and never
  stores the plain value. Wrong passcodes are rate limited (5 tries in 5 minutes).
- **Row-level security on every table.** Admins can reach only rows they own. Internal helper
  functions are not exposed through the API (`revoke execute … from anon, authenticated`).
- **AI stays on the server and only advises.** The `ai-assist` Edge Function holds the Gemini
  API key, serves signed-in admins for their own exams only, and has a daily request limit. Gemini
  returns structured JSON checked against a schema. Candidate answers are passed as untrusted data
  (instructions inside them are ignored), and suggestions never change a mark on their own.
- **Code runs in a sandbox, never in the app.** The `run-code` Edge Function sends code to
  [Judge0](https://judge0.com), with CPU, memory and per-attempt run limits. Hidden test cases
  never leave the server: candidates get only the samples, and grading after submit returns no
  details to the candidate.
- **The activity log can't be edited.** Admins can read their own workspace's log but have no
  insert, update or delete rights; only the database triggers write to it.
- **Snapshots are private.** Candidates can only add photos to their own session folder, and only
  while an attempt is in progress. Admins view photos of their own exams through signed links that
  expire after one hour.

Proctoring in the browser can be bypassed by a determined candidate, so the database decides
which warnings count. The recorded events and snapshots, plus the admin's review, are what the
final decision rests on.

## Tech stack

| Area      | Choice                                                                         |
| --------- | ------------------------------------------------------------------------------ |
| Framework | Angular 21 (standalone components, signals, new control flow), SSR enabled     |
| State     | NgRx Store, Effects and Entity                                                 |
| UI        | Angular Material 3 + CDK (drag and drop, clipboard, layout)                    |
| Backend   | Supabase: Postgres (RLS, PL/pgSQL functions), Auth, Storage, Edge Functions    |
| Vision    | MediaPipe Tasks Vision (BlazeFace), loaded only on exam pages                  |
| Code      | CodeMirror 6 (loaded on demand), Judge0 for compiling and running code         |
| AI        | Google Gemini (3.5 Flash-Lite) via its REST API, with JSON-schema output       |
| Quality   | ESLint (angular-eslint), Prettier, Husky + lint-staged, Vitest, GitHub Actions |

## Getting started

Requirements: Node.js 22+ and npm.

```bash
npm install
npm start
```

Open http://localhost:4200. The Supabase URL and publishable key are in
`src/environments/environment*.ts`.

### Your own Supabase project

1. Create a project and put its URL and publishable key in `src/environments/environment*.ts`.
2. Run the files in `supabase/migrations/` in name order (Supabase CLI: `supabase db push`, or paste
   each one into the SQL Editor). `20261101000000_initial_schema.sql` creates the base tables; each
   later file explains what it changes.
3. Deploy `supabase/functions/cleanup-snapshots` and schedule it to run daily
   (Supabase → Integrations → Cron).
4. For coding questions, deploy the code runner and give it a Judge0 server:

   ```bash
   supabase functions deploy run-code --no-verify-jwt
   supabase secrets set JUDGE0_URL=https://judge0-ce.p.rapidapi.com JUDGE0_RAPIDAPI_KEY=<key>
   ```

   Use the hosted Judge0 CE API on RapidAPI, or run Judge0 yourself with Docker and set
   `JUDGE0_URL` to it (plus `JUDGE0_AUTH_TOKEN` if you set one). `--no-verify-jwt` is needed
   because candidates have no Supabase account; the function checks access itself.

5. For the AI features, deploy the AI function and add a Gemini API key
   (aistudio.google.com → Get API key):

   ```bash
   supabase functions deploy ai-assist --no-verify-jwt
   supabase secrets set GEMINI_API_KEY=<key>
   ```

6. Open the app and sign up as an admin.

### Scripts

| Command          | What it does                                                |
| ---------------- | ----------------------------------------------------------- |
| `npm start`      | Dev server with live reload                                 |
| `npm run build`  | Production build (output in `dist/`)                        |
| `npm test`       | Unit tests in watch mode (`npm run test:ci` runs them once) |
| `npm run lint`   | ESLint on TypeScript and templates                          |
| `npm run format` | Format the code with Prettier (`format:check` only checks)  |

A pre-commit hook runs ESLint and Prettier on the files being committed.
CI (`.github/workflows/ci.yml`) runs format check, lint, tests and the build on every push and pull request.

## Project structure

```
src/app/
├── core/                    App-wide pieces
│   ├── guards/              Admin and candidate route guards
│   ├── layout/shell/        Admin toolbar + sidebar layout
│   ├── pages/               Landing (sign-in) and 404 pages
│   ├── services/            Supabase, admin auth, admin settings, notifications (toasts), theme
│   └── global-error-handler.ts
├── features/
│   ├── admin/
│   │   ├── store/           NgRx actions, reducer, effects, selectors (+ toast effects)
│   │   ├── components/      Exams, questions, question bank, candidates, results, calendar,
│   │   │                    activity log, settings, proctoring review
│   │   ├── grading.ts       Pure grading logic (unit tested)
│   │   └── admin.routes.ts  Lazy-loaded routes; registers the store slice
│   ├── auth/                Candidate session and auth store
│   └── candidate/
│       ├── exam/            Exam API, proctoring service, violation tracker (unit tested)
│       └── pages/           Home, welcome, camera check, exam, coding question, done
└── shared/
    ├── components/          Confirm dialog, code editor
    ├── models/              Exam, Question, Code, Candidate, Result, ProctoringEvent
    └── utils/               CSV, credential and date helpers (unit tested)

supabase/
├── migrations/              Schema, security and database functions, in order
└── functions/               cleanup-snapshots, run-code and ai-assist Edge Functions
```

### How an admin change flows

```
Component ──dispatch──▶ Action ──▶ Effect ──▶ SupabaseService ──▶ Supabase
    ▲                                 │
    └──── selectSignal ◀── Reducer ◀──┘ Success / Failure action ──▶ toast
```

Admin components never call Supabase directly. Every save dispatches an action; an effect performs
the request and dispatches a success or failure action; the reducer updates the store; a separate
effect shows the toast. Pages that keep their data to themselves (Question bank, Activity log,
Settings, and the AI features) call `SupabaseService` directly instead.

### How an exam sitting flows

```
Camera check ──▶ candidate_start_exam ──▶ questions (no answers), deadline, saved progress
     │
     ├─ each answer ──────────▶ candidate_save_answer
     ├─ "Run examples" ───────▶ run-code (run) ──▶ Judge0, sample cases only
     ├─ each violation ───────▶ candidate_log_event ──▶ warning n, or auto-submit at the limit
     └─ submit / time up ─────▶ candidate_submit ──▶ graded on the server ──▶ results
                                      └──▶ run-code (grade) ──▶ Judge0, all cases ──▶ code marks
```

## Database (Supabase)

| Table                      | Holds                                                                    |
| -------------------------- | ------------------------------------------------------------------------ |
| `exams`                    | Exam details and settings; `owner_id` is the admin's workspace           |
| `questions`                | `mcq`, `input` or `code`; options, correct answer, languages, test cases |
| `candidates`               | Name, username (unique, case-insensitive), email, `passcode_hash`, owner |
| `exam_assignments`         | Which candidate may take which exam, and whether they have submitted     |
| `exam_attempts`            | Attempts in progress: deadline, question order, saved answers            |
| `results`                  | Submitted answers, score, grading, violations, proctoring review         |
| `activity_log`             | Workspace history, written by triggers (admins can only read it)         |
| `admin_settings`           | Workspace name and default settings for new exams                        |
| `ai_usage`                 | AI requests per admin per day (daily limit)                              |
| `proctoring_events`        | Snapshots and violations for each attempt                                |
| `admin_users`              | Supabase Auth users who are admins (added on sign-up)                    |
| `candidate_sessions`       | Candidate session tokens                                                 |
| `candidate_login_attempts` | Failed sign-ins, for rate limiting                                       |

For MCQ questions, `correct_answer` stores the correct option's `id` (older rows may store its text;
both are supported).

## Roadmap

- [x] Phases 1-5: admin UI, NgRx state, grading, dashboard, theming, linting, tests and CI
- [x] Phase 6: database constraints and exam settings (pass mark, shuffling, proctoring options)
- [x] Phase 7: admin login, hashed candidate passcodes, row-level security
- [x] Phase 8: candidate exam-taking screen, server-side grading, webcam proctoring
- [x] Phase 9: proctoring review and automatic snapshot deletion
- [x] Candidates with several assigned exams; admin sign-up with private workspaces
- [x] Coding questions with a code editor, sample and hidden test cases, and Judge0
- [x] AI question generator and AI grading suggestions (Gemini)
- [x] Question bank, exam calendar with opening times, activity log and settings
- [ ] Hosted demo
