# OverClock API

FastAPI service for the OverClock dashboard. Everything lives flat in this
folder: `main.py` is the app, `config.py` the settings, `db.py` the database
plumbing and `alembic/` the migrations.

## Requirements

- Python 3.13 (the version the pins in `requirements.txt` were resolved with)
- A Postgres connection string. Render Postgres and Supabase both work.

## First-time setup

Run everything below from inside the `api/` folder.

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

## Configuration

The app reads these from the environment (`api/config.py`).

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string. There is no default, so anything that touches the database fails loudly without it. |
| `STORAGE_BACKEND` | `local` (default) or `r2`. See [File storage](#file-storage-scrum-83). |
| `LOCAL_STORAGE_DIR` | Where the local backend keeps files. Defaults to `byline-files` under the system temp directory. |
| `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | The bucket, when `STORAGE_BACKEND=r2`. All four are required. |

The password-reset mailer reads its own `RESET_*` variables; see
[Password reset](#password-reset-scrum-10).

For local work put it in an `api/.env` file, which is gitignored:

```
DATABASE_URL=postgresql://user:password@host:5432/overclock
```

Plain `postgresql://` and legacy `postgres://` URLs, as issued by Render and
Supabase, are accepted as is. The driver is pinned to psycopg 3 internally,
so switching providers is a change to this one variable and nothing else.

## Run the server

```bash
uvicorn main:app --reload
```

- <http://localhost:8000/health> returns `{"status": "ok"}`. It never touches
  the database, so it passes before one exists. Render uses it as the
  health check.
- <http://localhost:8000/docs> is the interactive API documentation.

## Sign-in

`POST /auth/sign-in` with JSON `{"email": "...", "password": "..."}`.

| Result | Status | Body |
| --- | --- | --- |
| Correct credentials | 200 | `{"id": 1, "full_name": "..."}` |
| Wrong password or unknown email | 401 | `{"detail": "Email or password is incorrect."}` |
| Too many failures | 429 | `{"detail": "Too many sign-in attempts. Try again later."}` plus a `Retry-After` header |

The two failure cases are deliberately identical in status, body and timing,
so a response never reveals whether an email is registered. The hash check
runs on both paths, against a dummy hash when there is no account.

Passwords are hashed with Argon2id (`security.py`) and never stored or logged
in plain text. Failures are rate-limited (`ratelimit.py`): 5 per account and
20 per client IP in any 15-minute window. A successful sign-in clears the
account's count. The counters live in the process, which is right for one
instance and would need a shared store if the API ever runs several.

### Sessions (SCRUM-13)

A successful sign-in starts a server-side session (`sessions.py`) and sets
the `byline_session` cookie: HTTP-only, Secure, SameSite=Lax, path `/`. The
browser never stores a token anywhere a script can read it. The database
keeps only the token's SHA-256 in `auth_session`.

| Endpoint | Result |
| --- | --- |
| `GET /auth/me` | 200 `{"id", "full_name", "roles"}`, or 401 when there is no live session |
| `POST /auth/sign-out` | 204. Revokes the session in the database, then clears the cookie |

A session ends after 2 hours idle or 30 days in total, whichever comes first,
and on sign-out. Signing in again retires the browser's previous token.

Ended sessions are kept for 7 days, then deleted (SCRUM-76). The cleanup,
`delete_old_ended_sessions()` in `sessions.py`, runs on every sign-in, so
there is no scheduled job to set up. Sessions still in use are never touched.
To keep them longer, change `HOW_LONG_TO_KEEP_ENDED_SESSIONS`.

Roles come from `membership` on every request, never from the cookie, so a
role change applies immediately. Protect a route with a dependency:

```python
from sessions import CurrentUser, current_user, require_role


@router.get("/review-queue")
def review_queue(user: CurrentUser = Depends(require_role("supervisor", "admin"))) -> ...: ...
```

`current_user` answers 401 (not signed in), `require_role` answers 403
(signed in, wrong role). The web app treats a 401 as "send to sign-in and
come back here afterwards".

The web app calls the API as `/api/...` on its own origin: Vite proxies it
locally and a rewrite in `render.yaml` does it on Render. That is what lets
a SameSite cookie travel without CORS.

Accounts are created through invite links (below), not by hand.

## Invites (SCRUM-11)

A new person joins through a link. `invite` holds who is invited (email),
what they join (organization, cohort, track, team, role), who sent it, and
only the SHA-256 of the URL token, as with sessions.

| Endpoint | Result |
| --- | --- |
| `GET /invites/{token}` | Public. `state` (`open`, `expired`, `used`, `revoked`), `email`, `role`, `expires_at`, `organization`, `cohort`, `track`, `invited_by` (name and email). 404 if no such link. Non-open states still answer, so the page can say who to ask for a new one. |
| `POST /invites/{token}/accept` | Body `{"full_name", "password", "timezone"}`. Creates the person and the membership in one transaction, stamps `accepted_at`, starts a session and sets the cookie, returns 201 `{"id", "full_name"}`. 410 when expired, used or withdrawn; 409 when the email already has an account; 422 when the password is under 10 characters. |

Invites last 30 days (`invites.INVITE_LIFETIME`). A link works once: the
`accepted_at` stamp is a conditional update, so two submits cannot both win.
An unknown `timezone` is stored as UTC; the profile page (SCRUM-17) fixes it.

Until the admin screens exist (SCRUM-39, SCRUM-42), make an invite with the
dev helper, with `DATABASE_URL` set and migrations applied. It creates the
organization, cohort, track, team and inviter by name if they are missing,
then prints the link once:

```bash
python scripts/create_invite.py you@example.com \
    --inviter lyric@example.com --inviter-name "Lyric James" \
    --cohort "Autumn 2026 · Cohort 7" --starts 2026-09-28 --ends 2026-12-18 \
    --track UX/UI --team Design --site http://localhost:5173
```

`--site` is where the web app runs; use the staging address to test there.

## Home screen (SCRUM-16)

`GET /me/home` (signed in) returns what the first-run screen P11 shows:
`full_name`, `timezone`, `organization`, `cohort` (name, `starts_on`,
`ends_on`), `track` (name, `onboarding_pack_url`), `supervisor` (the active
supervisor on the member's team: name and email) and `has_work`. 404 when
the person has no active membership.

`has_work` comes from `assignments.py`, the single rule for who an
assignment reaches: picked by `recipient_membership_ids`, or every one of
team / cohort / track that the assignment names matches the member. Same
organization only. My Work (SCRUM-14) should use `assigned_to()` from there
rather than writing its own query.

## Time (SCRUM-15)

Every timestamp is stored and compared in UTC. Whether work is overdue is decided on the server by `work.status_of`, which compares `due_at` with the current UTC time, so two people looking at the same assignment never disagree about whether it is late. The web app converts an instant to the viewer's timezone only when it renders, in `web/src/lib/time.ts`: the profile timezone (P18), else the browser's, else UTC. Relative wording ("in 3 hours", "2 days ago") is worked out in the browser from the viewer's own clock. Calendar dates such as a cohort's start and end are not instants and are not converted.

## Late policy (SCRUM-23)

Each assignment says what happens to work handed in after its due date.

| `late_policy` | Meaning |
| --- | --- |
| `not_accepted` | Nothing can be handed in once the due date has passed |
| `accepted_full_points` | Late work is still taken and worth full points |
| `accepted_half_points` | Late work is still taken but worth half points, rounded up (15 becomes 8) |

`late_cutoff_hours` is how long after the due date late work is still taken;
empty means no cutoff. "Accepted up to 48 hours late at half points" is
`accepted_half_points` with `48`. The database refuses any other policy and
any cutoff below 1 hour.

The rules live in one place, `late_policy.py`, so every page agrees:

| Function | Answers |
| --- | --- |
| `was_handed_in_late(assignment, handed_in_at)` | Did it come in after the exact due moment? Compared in UTC, so 11:59:59 PM on the due date is on time wherever the intern is |
| `last_moment_late_work_is_taken(assignment)` | When hand-ins stop being taken, or none if they never stop |
| `can_still_be_handed_in(assignment, at)` | Will it still take a hand-in right now? Call this before accepting one (P13) |
| `points_after_late_penalty(assignment, handed_in_at)` | What the work is worth after the policy |
| `late_penalty_ledger_row(assignment, approved_submission, first_handed_in_at)` | The negative ledger row for the points taken off, or none |

Lateness is judged on the **first** hand-in, so a resubmission the reviewer
asked for after the deadline does not make work late. When late work is
approved, the full award and the late penalty are two separate ledger rows,
written in one transaction, so the intern can see what was taken off and why.

My Work items carry `late_policy`, `late_cutoff_hours` and `handed_in_late`.
In the web app, `describeLatePolicy()` in `web/src/lib/latePolicy.ts` writes
the sentence P12 shows, with the last moment in the viewer's timezone.

## Profile (SCRUM-17)

The profile page (P18) reads and writes the signed-in person's own settings.
Both endpoints need a session, send `Cache-Control: no-store`, and answer 404
(the same message as `/me/home`) when the person has no active membership,
because byline consent lives on `membership`.

| Endpoint | Result |
| --- | --- |
| `GET /me/profile` | 200 with `full_name`, `email`, `photo_file_id`, `photo_url`, `timezone`, `contact_preference`, `contact_detail`, `email_assignments`, `email_reminders`, `email_digest`, `public_byline_consent` and `public_byline_consent_at`. |
| `PATCH /me/profile` | Takes any subset of the fields below and returns 200 with the full profile after the change, in one transaction. 422 when any field is invalid, and then nothing is changed. |

| Field | Rule |
| --- | --- |
| `full_name` | 1 to 200 characters after trimming. |
| `photo_file_id` | The id of a complete image the caller uploaded through `POST /files` (SCRUM-83), or `null` to clear the photo. Anything else is 422. The response's `photo_url` is a short-lived download URL for it, so clients read the photo from there and never build the URL themselves. |
| `timezone` | Must be an IANA name known to `zoneinfo.available_timezones()`, else 422. Unlike the invite flow, it never falls back to UTC. |
| `contact_preference` | `email`, `discord` or `phone`. Default `email`. |
| `contact_detail` | Up to 200 characters (a handle or number), or `null`. |
| `email_assignments`, `email_reminders`, `email_digest` | Booleans, all on by default. Assignments covers work assigned, reviewed and approved; reminders covers due soon; digest is the weekly summary. |
| `public_byline_consent` | Boolean, off by default. Turning it on stamps `public_byline_consent_at` with the current UTC time. Turning it off clears the flag and keeps the stamp as history. Sending `true` again does not move the stamp. |

Fields left out of a PATCH are not touched, and the ones above cannot be sent
as `null` except `photo_file_id` and `contact_detail`. Unknown fields are ignored,
`email` included: changing an email needs the verification flow (SCRUM-12).
Account emails (sign-in, password reset, invites, verification) have no
setting here and always send.

The consent columns are the ones on `membership` that the public byline page
(P16, SCRUM-37) reads, which is what keeps the two controls in sync.

## Email verification (SCRUM-12)

A verification link confirms a person owns their email address. Like
invites, the URL carries a random token and `email_verification` stores only
its SHA-256. Opening `/verify/{token}` (P04) lands on one of three screens.

| Endpoint | Result |
| --- | --- |
| `POST /verify/{token}` | Public. Uses the link and returns `{"state", "email", "verified_at"}`. `state` is `verified` (the link worked; `person.email_verified_at` is stamped), `expired` (24 hours have passed, or the email has changed since; `verified_at` is null) or `already_verified` (used before, or the address was confirmed another way). 404 if no such link. A POST so a mail scanner that prefetches the link cannot use it up. |
| `POST /verify/{token}/resend` | Public. After an expired link, sends a new one to the person's current email and returns 202 `{"email"}`. Only one live link at a time, so repeat clicks send nothing new. 409 when the link is not in the expired state. |

Links last 24 hours (`verifications.VERIFICATION_LIFETIME`) and work once:
`used_at` is a conditional update, as with invites.

There is no email service yet. `verifications.deliver` logs the link
(`SITE_URL` sets its origin, default `http://localhost:5173`); the
notifications work replaces it with a real send. To test the three screens,
make a link for an existing person:

```bash
python scripts/create_verification.py you@example.com            # confirmed, then already verified
python scripts/create_verification.py you@example.com --expired  # expired
```

## Password reset (SCRUM-10)

A person who forgot their password asks for a link by email, opens it (P03)
and sets a new one. Like invites and verification, the URL carries a random
token and `password_reset_token` stores only its SHA-256.

| Endpoint | Result |
| --- | --- |
| `POST /auth/forgot-password` | Public. Takes `{"email"}` and returns the same 200 message whether or not the address is known, so it cannot be used to find accounts. Limited per email and per IP (`ratelimit.FailureLimiter`). |
| `GET /auth/reset-password/{token}` | Public. Returns `{"state"}` so P03 can show the valid, expired or used screen before the form is filled. `Cache-Control: no-store`. |
| `POST /auth/reset-password/{token}` | Public. Takes `new_password` and `confirm_password`, marks the token used and revokes every live session for that person, so a stolen session does not survive a reset. |

Links last one hour (`password_reset.TOKEN_LIFETIME`) and work once.
SCRUM-78 also retires older unused links when a newer reset link
is requested or a password is successfully reset.

The forgot-password endpoint returns the same message for known and
unknown emails. However, known accounts require an additional database
write to create a reset token, so response times may differ slightly.
This timing difference should be reviewed before production deployment.

Delivery is SMTP, configured by `RESET_SMTP_HOST`, `RESET_SMTP_PORT` (default
587), `RESET_SMTP_USERNAME`, `RESET_SMTP_PASSWORD`, `RESET_SMTP_STARTTLS`
(default true), `RESET_FROM_EMAIL` and `RESET_WEB_BASE_URL`, the web origin
the link points at. Until they are set, the confirmation screen works but
`reset_mail` logs a warning and sends nothing; the token is never logged.
`render.yaml` declares `RESET_WEB_BASE_URL`, so Render asks for it when the Blueprint is created.
Tests use a mocked SMTP transport; a real-provider delivery has not been tried.
## Submissions (SCRUM-22)

The submission page (P14) shows every version of one member's work on an
assignment, each review with the written reason and a score per criterion,
and the comment thread on each version. One version's id names the whole
history; the page is at `/s/{id}`.

| Endpoint | Result |
| --- | --- |
| `GET /submissions/{id}` | Session required. `{"id", "assignment", "member", "versions"}`: `versions` oldest first, each with `reviews` (oldest first, each with `scores` in criterion order) and `comments` (oldest first; a reply carries its `parent_comment_id`). The member sees final reviews only; drafts (`is_final = false`) appear to supervisors and admins. 403 for anyone but the member who made it or a supervisor or admin in the same organization, and for an id that does not exist, so ids cannot be probed. |
| `POST /submissions/{id}/comments` | Same access. Takes `{"body", "parent_comment_id"?}` and returns 201 with the comment. 422 when the body is blank or the parent is not a top-level comment on this same version. |

My Work rows carry `submission_id` (null until the member hands something in)
so P10 can link straight to P14.

Nothing writes submissions or reviews until SCRUM-19 and the Sprint 4 review
cards, so seed one member's history to see the page:

```bash
python scripts/seed_submission.py amara@example.com --password "pick one"
```

It creates the organization, team, supervisor and member if they are missing,
and prints the two `/s/{id}` links. Running it again writes nothing new.

## My Points (SCRUM-29)

P15 (`/points`) reads one endpoint. The total is the SUM of the member's
`points_ledger` rows on every call, never a stored number (SCRUM-69).

| Endpoint | Behaviour |
| --- | --- |
| `GET /me/points` | Session required, `Cache-Control: no-store`. `{"total", "approved_pieces", "requirement", "entries"}`. `entries` newest first, each `{"id", "amount", "reason", "created_at", "kind", "assignment_id", "assignment_title", "submission_id", "awarded_by", "reverses_ledger_id"}`. 404 when the person has no active membership. |

- `kind` is worked out from the row: `correction` when `reverses_ledger_id`
  is set, `penalty` for a negative amount otherwise, else `award`.
- `awarded_by` is the person behind a `person` actor; `null` for a `system`
  row such as a late penalty.
- `requirement` is the cohort's completion requirement. Nothing sets one yet,
  so it is always `null` and the page shows the total without a progress bar.
- `points.awarded_points(db, review)` is what an approval awards: the review
  score, the sum of the review's criterion scores. SCRUM-28 writes the award
  row with it; change the rule there and both sides follow.

Nothing writes ledger rows until SCRUM-28, so seed one member's worth to see
the page (an award, a late penalty and the correction that reverses it):

```bash
python scripts/seed_points.py amara@example.com --password "pick one"
```

## Assignment page (SCRUM-18)

The assignment page (P12, `/a/:id` in the web app) reads one endpoint.

| Endpoint | Behaviour |
| --- | --- |
| `GET /assignments/{id}` | Session required, `Cache-Control: no-store`. `{"id", "title", "description", "set_by", "set_at", "due_at", "points", "is_mandatory", "status", "track", "cohort", "criteria", "reference_links", "attachments", "late_policy", "late_cutoff_hours", "submission_id", "can_submit"}`. 403 unless the assignment was targeted at one of the caller's active memberships, and for an id that does not exist, so ids cannot be probed. |

- **Who it is for** is decided by `assignments.assigned_to`, the same rule My
  Work uses, so a row on My Work always opens and nothing else does.
- `criteria` is the assessment checklist in `position` order: `text`, an
  optional `detail` line, and `max_points`. They are the same rows a review
  scores against (`review_criterion_score`).
- `status` is one of the six My Work group keys, from `work.status_of`.
- `due_at`, `late_policy` and `late_cutoff_hours` are the fields
  `describeLatePolicy()` needs (SCRUM-23).
- `submission_id` is the member's latest version, or null. With one, the page
  shows **View submission** (P14). Without one it shows **Submit** (P13) while
  `can_submit` is true, which is `late_policy.can_still_be_handed_in` right now.
- `reference_links` only ever contains `http(s)` URLs; anything else stored is
  dropped. `attachments` carries `name` and `size_bytes`. The R2 object key
  stays on the server until file storage can hand out downloads.

`scripts/seed_assignment.py` writes an assignment with all of this filled in
and no submission, for local and staging use until supervisors can author
assignments in the app (P22).

## File storage (SCRUM-83)

Files never pass through the API. The browser asks for an upload URL, PUTs
the bytes straight to storage, then confirms; a download is a short-lived URL
handed out after the access check. That keeps 25 MB uploads off the Render
instance and makes the progress bar on the submit page real.

| Endpoint | Behaviour |
| --- | --- |
| `GET /files/limits` | No session needed. `{"max_upload_mb", "allowed_types", "allowed_extensions", "max_text_chars"}`. |
| `POST /files` | Session required. `{"name", "content_type", "size_bytes"}` → 201 `{"id", "name", "content_type", "size_bytes", "status": "pending", "upload_url"}`. 413 `file_too_large`, 415 `file_type_not_allowed`, 403 with no active membership. Nothing is stored on a refusal. |
| `POST /files/{id}/complete` | Uploader only. Marks the row `complete` once the object is in storage at the declared size; 409 `upload_incomplete` until then. 403 for anyone else and for a missing id. |
| `GET /files/{id}` | Session required. `{..., "download_url"}` for a file the caller may open; 403 otherwise and for a missing id alike; 409 while pending. |
| `PUT`/`GET /files/local/{key}` | The local backend's stand-in for the bucket. 404 on any other backend. |

**Who may open a file** (`files.can_download`): the uploader always; a file
on a submission follows `work.can_view`; a profile photo is visible to anyone
active in that organization. Everyone else gets the same 403 as a missing id.

**Limits** (`storage.py`): 25 MB and a fixed list of content types with the
extensions each may carry (PDF, images, text, CSV, ZIP, Office). Both the
declared type and the extension must match, so a renamed executable is
refused. Keys are random under `org-{id}/`; the chosen filename lives in
`stored_file.name` and comes back as the download filename.

### Local backend

The default. `STORAGE_BACKEND=local` keeps files in a directory on this
machine, so development and CI need no bucket. In the compose stack they
live in the `files` volume.

### Cloudflare R2

Staging and production use `STORAGE_BACKEND=r2`. Once per account:

1. Cloudflare dashboard → **R2 Object Storage** → **Create bucket** (the name
   becomes `R2_BUCKET`).
2. **Manage R2 API Tokens** → **Create API token**, *Object Read & Write*,
   scoped to that bucket. Copy the Access Key ID, the Secret Access Key (shown
   once) and the S3 endpoint, `https://<account-id>.r2.cloudflarestorage.com`.
3. On the bucket, **Settings → CORS policy**:

   ```json
   [
     {
       "AllowedOrigins": ["https://byline-web-187u.onrender.com", "http://localhost:5173"],
       "AllowedMethods": ["GET", "PUT"],
       "AllowedHeaders": ["Content-Type", "Content-Length"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. Render → `byline-api` → **Environment**: `STORAGE_BACKEND=r2` and the four
   `R2_*` values. Never in a file in this repository.

The bucket is on a personal Cloudflare account for now and moves into The
Emerson Empire's account under SCRUM-75: create it there the same way, swap
the four values on Render and copy the objects across.

Every storage test runs on the local backend or a stubbed client. One,
`test_real_bucket_round_trip`, uses the real bucket and skips unless the
four `R2_*` variables are set:

```bash
R2_ENDPOINT=... R2_BUCKET=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... \
  python -m pytest tests/test_storage.py -k real_bucket
```

## Tests

```bash
python -m pytest
```

Most tests need no database. The ledger tests in `tests/test_ledger.py`
check a Postgres trigger, so they run only when `DATABASE_URL` points at a
database that has had `alembic upgrade head` applied, and skip otherwise.
CI has no Postgres yet, so they skip there and run locally.

## Code style

Ruff is the single source of truth, configured in `pyproject.toml`. Line
length is 100. The rule families and what each one enforces:

| Rules | What they enforce |
| --- | --- |
| `E`, `W` | PEP 8 layout and whitespace |
| `F` | No unused imports or undefined names |
| `I` | Import order: standard library, third party, then our own modules |
| `N` | `snake_case` functions and variables, `PascalCase` classes |
| `ANN` | A type hint on every function signature |

Install the dev tools once, then run both before opening a pull request:

```bash
pip install -r requirements-dev.txt
ruff check .     # lint
ruff format .    # format in place
```

Both must pass. If a rule feels wrong, change it in `pyproject.toml` in its
own pull request rather than adding `# noqa` to the code.

## Migrations

Alembic takes the database URL from `config.py`, never from `alembic.ini`,
so `DATABASE_URL` must be set for every Alembic command.

```bash
alembic upgrade head                               # apply migrations
alembic revision --autogenerate -m "describe it"   # after changing models
```

Autogenerate only sees models that are imported by the time `alembic/env.py`
runs, so import new model modules there as they are added.

## Layout

| Path | Purpose |
| --- | --- |
| `main.py` | FastAPI app and routes |
| `config.py` | Settings loaded from the environment with pydantic-settings |
| `db.py` | SQLAlchemy engine, session factory and declarative `Base` |
| `alembic.ini`, `alembic/` | Migration config and scripts |
| `scripts/create_invite.py` | Dev helper: make an invite link (goes away with SCRUM-39/42) |
| `scripts/seed_submission.py` | Dev helper: one member's reviewed, resubmitted submission for P13 and P14 (goes away with SCRUM-19 and the Sprint 4 review cards) |
| `scripts/seed_points.py` | Dev helper: three ledger rows for P15 on top of seed_submission.py (goes away with SCRUM-28) |
| `tests/` | pytest suite |
| `requirements.txt` | Pinned dependencies |
| `requirements-dev.txt` | Dev tools on top of the runtime pins (ruff) |
| `pyproject.toml` | Ruff configuration, the code style rules |
