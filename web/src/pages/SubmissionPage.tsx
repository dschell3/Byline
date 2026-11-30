import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useOutletContext, useParams } from 'react-router';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Kbd } from '../components/ui/Kbd';
import { FileLink } from '../components/FileLink';
import { ReviewCard } from '../components/ReviewCard';
import { ReviewForm } from '../components/ReviewForm';
import { When } from '../components/When';
import type { CurrentUser } from '../lib/auth';
import { fetchHome } from '../lib/home';
import { canReview } from '../lib/review';
import {
  decisionMessage,
  fetchQueue,
  nextAfterDecision,
  stepThrough,
  trailOf,
  type QueueState,
  type QueueTrail,
} from '../lib/reviewQueue';
import { useShortcuts } from '../lib/shortcuts';
import { pointsLabel } from '../lib/work';
import { formatInstant, viewerTimeZone } from '../lib/time';
import {
  badgeStatus,
  fetchSubmission,
  fileRows,
  postComment,
  threads,
  versionLabel,
  SubmissionError,
  type Comment,
  type Criterion,
  type Submission,
  type Version,
} from '../lib/submission';

// P14, "/s/:id": every version of one piece of work, its reviews and the comments on each,
// oldest first. SCRUM-22. One id names a version; the page shows the whole history and
// scrolls to the version that was asked for. A supervisor reviews the latest version here,
// on the same page the queue links to (P20, SCRUM-26).
// SCRUM-25: opened from the queue, the page knows where it sits in it. j and k step to the
// next and previous submission, and a decision loads the next one waiting.

type State =
  | { status: 'loading' }
  // `id` is the one this was loaded for, so stepping to the next one never shows the last.
  | { status: 'ready'; id: string; submission: Submission }
  | { status: 'forbidden' }
  | { status: 'error' };

const SECTION_TITLE = 'm-0 font-serif text-[18px] font-semibold leading-7 text-ink';
const EYEBROW = 'm-0 text-meta uppercase tracking-[0.06em] text-ink-meta';

function CommentRow({
  comment,
  timeZone,
  reply = false,
  onReply = undefined,
}: {
  comment: Comment;
  timeZone: string;
  reply?: boolean;
  onReply?: (() => void) | undefined;
}) {
  return (
    <div className={reply ? 'ml-6 border-l-2 border-line pl-4' : ''}>
      <p className="m-0 text-meta text-ink-meta">
        <span className="font-semibold text-ink">{comment.author_name}</span> ·{' '}
        <When iso={comment.created_at} timeZone={timeZone} />
      </p>
      <p className="m-0 mt-1 whitespace-pre-line text-body text-ink-body">{comment.body}</p>
      {onReply && (
        <button
          type="button"
          onClick={onReply}
          className="mt-1 bg-transparent p-0 text-meta font-semibold text-link hover:underline"
        >
          Reply
        </button>
      )}
    </div>
  );
}

function CommentForm({
  versionId,
  parent,
  onPosted,
  onCancel,
}: {
  versionId: number;
  parent: Comment | null;
  onPosted: (comment: Comment) => void;
  onCancel: () => void;
}) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fieldId = `comment-${versionId}-${parent?.id ?? 'new'}`;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) {
      setError('Write something first.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const posted = await postComment(versionId, body.trim(), parent?.id ?? null);
      setBody('');
      onPosted(posted);
    } catch {
      setError('Your comment was not saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={parent ? 'ml-6 pl-4' : ''}>
      <label htmlFor={fieldId} className="m-0 block text-meta font-medium text-ink-body">
        {parent ? `Reply to ${parent.author_name}` : 'Add a comment'}
      </label>
      <textarea
        id={fieldId}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        rows={3}
        maxLength={4000}
        className="mt-1 w-full rounded-md border border-line bg-surface p-3 text-body text-ink focus:outline focus:outline-2 focus:outline-primary"
      />
      {error && (
        <p role="alert" className="m-0 mt-1 text-meta text-danger-text">
          {error}
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <Button type="submit" size="sm" loading={busy}>
          {parent ? 'Post reply' : 'Post comment'}
        </Button>
        {parent && (
          <Button type="button" size="sm" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function VersionSection({
  version,
  total,
  current,
  timeZone,
  onComment,
  review = null,
}: {
  version: Version;
  total: number;
  current: boolean;
  timeZone: string;
  onComment: (versionId: number, comment: Comment) => void;
  // The supervisor's form, when this version can be reviewed.
  review?: {
    criteria: Criterion[];
    onReviewed: (submission: Submission) => void;
    autoFocus: boolean;
  } | null;
}) {
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const grouped = threads(version.comments);

  return (
    <section
      id={`version-${version.id}`}
      aria-labelledby={`version-${version.id}-title`}
      aria-current={current ? 'true' : undefined}
      className={`rounded-xl border bg-surface p-5 lg:p-6 ${
        current ? 'border-primary' : 'border-line'
      }`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id={`version-${version.id}-title`} className={SECTION_TITLE}>
            {versionLabel(version.version, total)}
          </h2>
          <p className="m-0 mt-0.5 text-meta text-ink-meta">
            Submitted <When iso={version.submitted_at} timeZone={timeZone} />
          </p>
        </div>
        <span className="self-start">
          <Badge status={badgeStatus(version.status)} />
        </span>
      </div>

      {version.content && (
        <div className="mt-4">
          <h3 className="text-card-title text-ink">Submitted work</h3>
          {version.submission_kind === 'text' ? (
            <p className="mt-2 whitespace-pre-wrap break-words text-body text-ink-body">
              {version.content}
            </p>
          ) : (version.submission_kind === 'link' || version.submission_kind === 'pr') &&
            (version.content.startsWith('https://') || version.content.startsWith('http://')) ? (
            <a
              href={version.content}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 block break-all text-body text-link underline"
            >
              {version.content}
            </a>
          ) : null}
        </div>
      )}

      {version.file_keys.length > 0 && (
        <ul className="m-0 mt-4 flex list-none flex-col gap-1 p-0">
          {fileRows(version).map((row) => (
            <li key={row.kind === 'link' ? row.id : row.name} className="text-body text-ink-body">
              {row.kind === 'link' ? (
                <FileLink fileId={row.id} name={row.name} sizeBytes={row.size_bytes} />
              ) : (
                <>
                  {row.name}
                  <span className="text-meta text-ink-meta"> · not available to download</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <h3 className="m-0 mt-6 text-card-title text-ink">Review</h3>
      {version.reviews.length === 0 && !review ? (
        <p className="m-0 mt-2 text-body text-ink-body">Not reviewed yet.</p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {version.reviews.map((item) => (
            <ReviewCard key={item.id} review={item} timeZone={timeZone} />
          ))}
          {review && (
            <ReviewForm
              versionId={version.id}
              criteria={review.criteria}
              onReviewed={review.onReviewed}
              autoFocus={review.autoFocus}
            />
          )}
        </div>
      )}

      <h3 className="m-0 mt-6 text-card-title text-ink">
        Comments{' '}
        <span className="text-meta font-medium text-ink-meta">{version.comments.length}</span>
      </h3>
      <div className="mt-3 flex flex-col gap-4">
        {grouped.map((thread) => (
          <div key={thread.comment.id} className="flex flex-col gap-3">
            <CommentRow
              comment={thread.comment}
              timeZone={timeZone}
              onReply={() => setReplyTo(thread.comment)}
            />
            {thread.replies.map((item) => (
              <CommentRow key={item.id} comment={item} timeZone={timeZone} reply />
            ))}
            {replyTo?.id === thread.comment.id && (
              <CommentForm
                versionId={version.id}
                parent={thread.comment}
                onPosted={(posted) => {
                  setReplyTo(null);
                  onComment(version.id, posted);
                }}
                onCancel={() => setReplyTo(null)}
              />
            )}
          </div>
        ))}
        {replyTo === null && (
          <CommentForm
            versionId={version.id}
            parent={null}
            onPosted={(posted) => onComment(version.id, posted)}
            onCancel={() => undefined}
          />
        )}
      </div>
    </section>
  );
}

export default function SubmissionPage() {
  const { id = '' } = useParams();
  const user = useOutletContext<CurrentUser>();
  const [state, setState] = useState<State>({ status: 'loading' });
  const navigate = useNavigate();
  const { queue: trail = null, decided = '' } = (useLocation().state as QueueState | null) ?? {};
  // The profile's zone first, then the browser's (SCRUM-15), the same source P10 uses.
  const [timeZone, setTimeZone] = useState(() => viewerTimeZone(null));

  useEffect(() => {
    let current = true;
    fetchHome()
      .then((home) => current && home && setTimeZone(viewerTimeZone(home.timezone)))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    fetchSubmission(id)
      .then((submission) => current && setState({ status: 'ready', id, submission }))
      .catch((error: unknown) => {
        if (!current) return;
        const forbidden = error instanceof SubmissionError && error.status === 403;
        setState({ status: forbidden ? 'forbidden' : 'error' });
      });
    return () => {
      current = false;
    };
  }, [id]);

  const loaded = state.status === 'ready' && state.id === id;

  useEffect(() => {
    if (!loaded) return;
    document.getElementById(`version-${id}`)?.scrollIntoView({ block: 'start' });
  }, [loaded, id]);

  const current = Number(id);
  const previousId = trail ? stepThrough(trail.ids, current, -1) : null;
  const nextId = trail ? stepThrough(trail.ids, current, 1) : null;
  const go = (to: number | null, queue: QueueTrail | null, message = '') => {
    if (to === null) return;
    const next: QueueState = { queue: queue ?? undefined, decided: message || undefined };
    navigate(`/s/${to}`, { state: next });
  };

  useShortcuts({ j: () => go(nextId, trail), k: () => go(previousId, trail) }, trail !== null);

  const addComment = useCallback((versionId: number, comment: Comment) => {
    setState((previous) => {
      if (previous.status !== 'ready') return previous;
      return {
        status: 'ready',
        id: previous.id,
        submission: {
          ...previous.submission,
          versions: previous.submission.versions.map((v) =>
            v.id === versionId ? { ...v, comments: [...v.comments, comment] } : v,
          ),
        },
      };
    });
  }, []);

  // The API answers a review with the whole new history, so the page redraws from it. From the
  // queue, it asks the queue again (someone else may have reviewed some meanwhile) and moves on
  // to the next one waiting, or back to the queue when there is nothing left.
  const reviewed = useCallback(
    async (submission: Submission) => {
      setState({ status: 'ready', id, submission });
      if (!trail) return;
      const latest = submission.versions[submission.versions.length - 1];
      const message = decisionMessage(
        latest?.status === 'approved' ? 'approved' : 'changes_requested',
        submission.member.full_name,
        submission.assignment.title,
      );
      let fresh;
      try {
        fresh = await fetchQueue(trail.filters);
      } catch {
        return; // The decision is saved and shown; the reviewer can go back to the queue.
      }
      const freshTrail = trailOf(fresh, trail.filters);
      const next = nextAfterDecision(trail.ids, Number(id), freshTrail.ids);
      if (next === null) {
        const done: QueueState = { decided: message };
        navigate('/review', { state: done });
      } else {
        go(next, freshTrail, message);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, trail, navigate],
  );

  if (state.status === 'loading' || (state.status === 'ready' && !loaded)) return null;
  if (state.status === 'forbidden') {
    return (
      <main className="flex-1 px-4 py-10 lg:px-14">
        <h1 className="m-0 text-page-title">You do not have access to this</h1>
        <p className="m-0 mt-2 text-body text-ink-body">
          Only the person who handed it in and their supervisors can open a submission.{' '}
          <Link to="/" className="text-link">
            Back to My work
          </Link>
        </p>
      </main>
    );
  }
  if (state.status === 'error') {
    return (
      <p role="alert" className="p-8 text-body text-ink">
        This submission could not be loaded. Reload the page to try again.
      </p>
    );
  }

  const { submission } = state;
  const { assignment, member, versions } = submission;
  const requested = versions.find((v) => String(v.id) === id) ?? versions[versions.length - 1];
  const due = assignment.due_at ? formatInstant(assignment.due_at, timeZone) : null;

  const position = trail ? trail.ids.indexOf(current) : -1;

  return (
    <main className="flex-1 px-4 pb-12 pt-6 lg:px-14 lg:pt-14">
      {decided && (
        <p role="status" className="m-0 mb-4 text-body font-semibold text-ink">
          {decided}
        </p>
      )}
      {trail && (
        <nav
          aria-label="Review queue"
          className="z-10 mb-6 sm:sticky sm:top-2 flex max-w-[960px] flex-col gap-3 rounded-lg border border-line bg-surface-recessed px-4 py-3 shadow-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="m-0 text-meta text-ink-body">
            <Link to="/review" className="font-semibold text-link">
              Review queue
            </Link>
            {position >= 0 && ` · ${position + 1} of ${trail.ids.length}`}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={previousId === null}
              aria-keyshortcuts="k"
              onClick={() => go(previousId, trail)}
            >
              Previous
              <Kbd>k</Kbd>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={nextId === null}
              aria-keyshortcuts="j"
              onClick={() => go(nextId, trail)}
            >
              Next
              <Kbd>j</Kbd>
            </Button>
          </div>
        </nav>
      )}
      <p className={EYEBROW}>Submission</p>
      <div className="mt-1 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <h1 className="m-0 text-page-title tracking-[-0.01em]">{assignment.title}</h1>
        <span className="self-start">
          <Badge status={badgeStatus(requested.status)} />
        </span>
      </div>
      <p className="m-0 mt-2 text-body text-ink-body">
        {member.full_name} · {pointsLabel(assignment.points_value)}
        {due && (
          <>
            {' '}
            · Due{' '}
            <time dateTime={assignment.due_at ?? undefined} title={due.full}>
              {due.date}, {due.time}
            </time>
          </>
        )}
      </p>

      <nav aria-label="Versions" className="mt-5">
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {versions.map((v) => (
            <li key={v.id}>
              <Link
                to={`/s/${v.id}`}
                aria-current={v.id === requested.id ? 'page' : undefined}
                className={`inline-flex h-btn-sm items-center rounded-md border px-3 text-[13px] font-semibold no-underline ${
                  v.id === requested.id
                    ? 'border-primary bg-primary text-primary-on'
                    : 'border-line bg-surface text-ink hover:bg-surface-recessed'
                }`}
              >
                {versionLabel(v.version, versions.length)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-6 flex max-w-[960px] flex-col gap-6">
        {versions.map((v) => (
          <VersionSection
            key={v.id}
            version={v}
            total={versions.length}
            current={v.id === requested.id}
            timeZone={timeZone}
            onComment={addComment}
            review={
              canReview(user?.roles ?? [], v, versions)
                ? {
                    criteria: assignment.criteria ?? [],
                    onReviewed: reviewed,
                    autoFocus: trail !== null,
                  }
                : null
            }
          />
        ))}
      </div>
    </main>
  );
}
