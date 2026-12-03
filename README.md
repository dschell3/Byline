<img src="img/byline-logo.svg" alt="Byline" width="200">

# Byline

A web dashboard for assigning, submitting and reviewing intern work. Approved work earns points and goes on the intern's record of completed work.

Team Overclock · CSC 190/191 Senior Project, Sacramento State, Fall 2026 to Spring 2027
Client: The Emerson Empire · Advisor: Kenneth Elliott

> **Status:** Sprint 4 is done, and so is the fall semester. The full loop works on the live site. A supervisor's assignment shows up on the intern's My Work. The intern hands in text, a file, a link or a pull request. A reviewer scores it against the assignment's criteria, then approves it or asks for changes. An approval writes to the points ledger, and My Points reads from that. The app uses the client's theme. Sprint 5 starts with the spring semester. The plan is in [Timeline](#timeline).

## Synopsis

The Emerson Empire runs a remote internship program with 25 to 30 interns across five tracks. The founder assigns, tracks and reviews all of their work by hand. She uses a spreadsheet, WhatsApp and email. The sheet can't remind anyone, collect work, keep feedback next to a submission, or show what is due. One person is the bottleneck for every intern.

Byline replaces the sheet. Supervisors post assignments with scoring criteria. Interns see everything assigned to them on one page, grouped by what it needs from them, and submit from there. Reviewers work through a queue. They score each criterion and write a reason. The intern sees the full history of a submission on one screen. Approved work adds to a points ledger. In CSC 191 it also goes on a public page of the intern's approved work. That page is their byline.

## Screens

These are the four screens the demo walks through. They are the Figma frames, in the client's theme. The app is built from them.

| My Work (P10) | Assignment page (P12) |
| --- | --- |
| <img src="img/p10-my-work.png" alt="My Work: assignments grouped by what they need from the intern" width="420"> | <img src="img/p12-assignment.png" alt="Assignment page with the criteria checklist, late policy and reference links" width="420"> |

| Submission history (P14) | Review screen (P20) |
| --- | --- |
| <img src="img/p14-submission.png" alt="A submission's history, per-criterion scores and comments" width="420"> | <img src="img/p20-review.png" alt="Review screen with criteria scoring, approve and request changes" width="420"> |

## Features

Built in CSC 190:

- Sign-in with three roles: member, supervisor, admin.
- Invites, email verification and password reset.
- Assignments with per-criterion scoring, a late policy and reference files.
- Submissions as text, a file, a link or a pull request. Resubmit after feedback.
- A review queue you can drive from the keyboard.
- A review screen that scores each criterion. Requesting changes needs a reason.
- A points ledger that only appends. Late penalties and corrections are rows, not edits.
- My Points.
- File storage on Cloudflare R2.
- The client's theme.

Planned for CSC 191:

- The public byline page. The intern picks what to show, and the organization clears each item.
- Supervisor and admin screens: write assignments, invite a cohort, correct points.
- Notifications.
- An AI review assistant that drafts a score and feedback for the reviewer. It never approves work or awards points.

Nice to have: Excel import, GitHub, WhatsApp and calendar integrations, analytics.

## Tech stack

| Layer | Choice |
| --- | --- |
| Front end | React 19, TypeScript, Vite, Tailwind CSS 3, React Router |
| API | Python 3.13, FastAPI, SQLAlchemy 2, Alembic, psycopg 3 |
| Database | PostgreSQL 16 |
| File storage | Cloudflare R2 (S3 API) in staging, local disk in development |
| Quality | ruff (Python), ESLint with the Airbnb config and Prettier (TypeScript), pre-commit hooks, pytest, Vitest |
| CI | GitHub Actions: pytest, ruff, vitest and eslint on every pull request |
| Hosting | Render: static site, web service and managed Postgres, declared in `render.yaml` |
| Local | Docker Compose |

## Architecture

Two deployable pieces and a database. The React app in `web/` is a single-page app. It talks to the FastAPI service in `api/` over JSON on the same origin, so the session cookie needs no CORS. The API owns the schema. Tables are SQLAlchemy models, and Alembic migrations create them. Nobody edits the schema by hand. Files don't pass through the API. The browser uploads straight to storage with a signed URL.

The design system is in `web/src/styles/tokens.css` (colour, type and spacing as CSS variables, with light and dark values) and `web/src/components/ui/`. The `/tokens` route shows all of it in both themes.

| Path | What it holds |
| --- | --- |
| `web/` | React front end, with its own README |
| `api/` | FastAPI service, models, migrations, dev scripts and tests, with its own README |
| `docs/` | ERD and design notes |
| `img/` | Logo and screen images for this README and the Git guide |
| `docker-compose.yml` | Local stack: web, api and Postgres 16 |
| `render.yaml` | Hosted stack on Render |
| `.github/workflows/ci.yml` | The four CI checks |

### Entity-relationship diagram

This is the core of the schema. Every table, column and decision is in [`docs/erd.md`](docs/erd.md). GitHub draws the full diagram there.

```mermaid
erDiagram
    organization ||--o{ membership : has
    person ||--o{ membership : "joins as"
    organization ||--o{ team : has
    organization ||--o{ cohort : has
    organization ||--o{ track : has
    team |o--o{ membership : "0 or 1"
    cohort |o--o{ membership : "0 or 1"
    track |o--o{ membership : "0 or 1"
    membership ||--o{ assignment : creates
    assignment ||--o{ assessment_criterion : "scored by"
    assignment ||--o{ submission : receives
    membership ||--o{ submission : "hands in"
    submission ||--o{ stored_file : attaches
    submission ||--o{ review : gets
    review ||--o{ review_criterion_score : "one per criterion"
    submission ||--o{ submission_comment : has
    membership ||--o{ points_ledger : earns
    submission |o--o{ points_ledger : "awarded for"
    points_ledger |o--o| points_ledger : reverses
```

The points ledger only appends. A database trigger enforces it. A correction is a new row that reverses an old one, never an edit.

## Getting started

You need [Docker Desktop](https://www.docker.com/products/docker-desktop)
and [Git](https://git-scm.com). Nothing else.

1. Clone the repository and go into it:
   `git clone https://github.com/dschell3/Byline.git && cd Byline`
2. Create your local settings file from the template:
   `cp .env.example .env` (the defaults work as they are)
3. Start everything:
   `docker compose up`
   The first run takes a few minutes while it downloads and builds.
4. Open http://localhost:5173 for the app and
   http://localhost:8000/docs for the API.

`Ctrl+C` stops it. `docker compose down -v` wipes the database for a fresh
start. To run the API or front end without Docker, see `api/README.md` and
`web/README.md`.

## Developer instructions

[`CONTRIBUTING.md`](CONTRIBUTING.md) covers naming, branching, commits and review. [`GIT-GUIDE.md`](GIT-GUIDE.md) covers the day-to-day Git workflow in VS Code. The short version:

- Branch from `main` as `yourname/scrum-NN-short-description`. One branch per Jira card.
- Start every commit message with the Jira key, for example `SCRUM-61 feat(api): ...`.
- Install the hooks once per clone: `pip install pre-commit && pre-commit install`.
- Every change goes through a pull request. It needs one approval and all four CI checks green. Nothing is pushed to `main` directly.
- If your card adds a migration, merge `main` first and check that `alembic heads` prints one revision. Two migrations off the same parent merge cleanly in git and then break the API's start command.

Local accounts come from the dev scripts in `api/scripts/`. One makes an invite link. One seeds an assignment. One seeds a submission with its review history. Each script's docstring is its manual. They go away as the admin screens that replace them land in CSC 191.

The client and one maintainer can reach the production database. Everyone else develops against the local Postgres from Docker Compose. That is why `.env.example` points there.

## Testing

```bash
cd api && python -m pytest          # API: 26 test files
cd web && npm test                  # front end: 23 test files, Vitest
```

Both run in CI on every pull request. API tests that need a database only run when `DATABASE_URL` points at a Postgres with the migrations applied. Otherwise they skip. So run them locally against Docker's Postgres before you open a pull request. The web suite renders every page with mocked API responses. It checks keyboard paths as well as clicks.

## Deployment

- Front end: https://byline-web-187u.onrender.com/
- API health check: https://byline-api-2gth.onrender.com/health

Every merge to `main` deploys both services. The stack is declared in `render.yaml`. The services run in The Emerson Empire's own Render account on paid plans. The API doesn't sleep, and the database isn't deleted on a schedule. Migrations run on boot, before the API starts. Files live in a Cloudflare R2 bucket. The four `R2_*` variables and `STORAGE_BACKEND=r2` are set in the Render dashboard and never committed.

## Timeline

Fall dates are merge dates on `main`. Spring sprints are the Jira plan as it stands in December; their dates are estimates and will move once the client's feedback over the break comes in. Every card is in [Jira](https://csus-team-notchuds.atlassian.net/jira/software/projects/SCRUM/boards/1/backlog).

```mermaid
%%{init: {"theme": "base", "themeVariables": {
  "fontFamily": "sans-serif",
  "titleColor": "#C3A36A", "textColor": "#C3A36A", "taskTextOutsideColor": "#C3A36A",
  "sectionBkgColor": "transparent", "altSectionBkgColor": "transparent", "sectionBkgColor2": "transparent",
  "gridColor": "#8A9690",
  "doneTaskBkgColor": "#285141", "doneTaskBorderColor": "#285141", "taskTextColor": "#FFFFFF", "taskTextDarkColor": "#C3A36A",
  "taskBkgColor": "#C3A36A", "taskBorderColor": "#C3A36A",
  "activeTaskBkgColor": "#C3A36A", "activeTaskBorderColor": "#C3A36A",
  "critBkgColor": "#285141", "critBorderColor": "#285141"
}}}%%
gantt
    title Byline, CSC 190 and 191
    dateFormat YYYY-MM-DD
    axisFormat %b %d
    todayMarker off

    section CSC 190 (done)
    Repository created                 :milestone, crit, 2026-09-20, 0d
    Sprint 1, foundations              :done, 2026-10-13, 2026-10-19
    Sprint 2, accounts                 :done, 2026-10-20, 2026-11-01
    Sprint 3, submissions              :done, 2026-11-02, 2026-11-15
    Sprint 4, review and points        :done, 2026-11-17, 2026-11-30
    Presentation on the live site      :milestone, crit, 2026-12-07, 0d
    This README                        :milestone, crit, 2026-12-11, 0d

    section CSC 191 (planned)
    Sprint 5, supervisor views                :2027-01-25, 14d
    Sprint 6, admin screens and the byline    :2027-02-08, 14d
    Sprint 7, email, AI assistant, monitoring :2027-02-22, 14d
    Sprint 8, accessibility and security      :2027-03-08, 14d
    Sprint 9, handover and showcase           :2027-03-29, 14d
    Final presentation                        :milestone, 2027-05-03, 0d
```

| Sprint | What it delivers | Jira |
| --- | --- | --- |
| 1 | Front end and API scaffolds, style guide and lint hooks, CI with branch protection, the schema and first migration, the append-only ledger, design tokens and base components, Docker Compose, staging on Render with auto-deploy | SCRUM-2 to 7, subtasks 60 to 74 |
| 2 | Sign-in and sessions, forgot password, invites, email verification, My Work, due dates in the intern's timezone, first-run home, profile | SCRUM-8 to 17 |
| 3 | Assignment page with criteria, submit text, file, link or PR, recover a failed upload, resubmit, submission history, late policy, the client's accounts, theme and sidebar | SCRUM-18 to 23, 75 to 82 |
| 4 | Review queue with keyboard navigation, review screen, required reason for changes, points ledger, My Points, file storage, the client's wording and readability fixes | SCRUM-24 to 29, 83 to 85 |
| 5 | Supervisor views: post to a cohort, my assignments, results at a glance, overdue and stalled, My Teams, a person's record | SCRUM-30 to 35 |
| 6 | My Byline and the public byline page, invite a cohort, roster, org-wide progress, first-time setup, cohorts, tracks, Updates, audit log, success measures | SCRUM-36 to 47 |
| 7 | Mail that reaches the inbox, email notifications and reminders, unsubscribe, the AI review assistant, error monitoring | SCRUM-48 to 53 |
| 8 | Screen reader and keyboard-only paths, reading work offline, fast pages on slow connections, proof that no role can reach data it should not | SCRUM-54 to 57 |
| 9 | Handover documentation for the founder, the full loop run end to end before the showcase | SCRUM-58, 59 |

## Team

| Name | Role | GitHub |
| --- | --- | --- |
| Jangbahadar Singh | Team lead, CI and deployment | [Jsingh651](https://github.com/Jsingh651) |
| Darren Schell | Backend and AI | [dschell3](https://github.com/dschell3) |
| Arav Parmar | Front end and AI | [arav0328](https://github.com/arav0328) |
| Shamrit Phagura | Design system and UI components | [0x5h4mkp](https://github.com/0x5h4mkp) |
| Aaditya Kumar | Database and backend | [aadityakr2002](https://github.com/aadityakr2002) |
| Ibrahim Al-Jawi | Full-stack features | [cakey1](https://github.com/cakey1) |

## License

Byline's own license is to be decided with the client. Until then, the charter governs (section 3.4): the six team members hold nominal ownership of the software, The Emerson Empire receives the source and the running application with its documentation, and the CSUS Computer Science Department may use both as examples of student work.

Everything Byline is built on is open source under permissive terms. Each package ships its own license text, and it stays with the code.

| Component | License |
| --- | --- |
| Python, FastAPI, Pydantic, SQLAlchemy, Alembic, argon2-cffi | PSF, MIT |
| Starlette, Uvicorn, httpx | BSD-3-Clause |
| psycopg 3 | LGPL-3.0, used unmodified as a library |
| boto3 (the R2 client) | Apache-2.0 |
| PostgreSQL | PostgreSQL License |
| React, React Router, Vite, Tailwind CSS | MIT |
| TypeScript | Apache-2.0 |

None of these require Byline's source to be published. An open-source notices page listing every dependency's notice is part of the handover documentation in Sprint 9. The cost estimate, section 9, has the full list and what each license asks of the client.

## Links

[Jira](https://csus-team-notchuds.atlassian.net/jira/software/projects/SCRUM/boards/1/backlog) · [Figma](https://www.figma.com/design/iJjtNcHW10AKhJZD71hQFN/Byline-UI-Mockup--CSC-190-?node-id=507-27465&p=f&t=fTBl1kkJHXqwKWKA-0) · [Live site](https://byline-web-187u.onrender.com/)
