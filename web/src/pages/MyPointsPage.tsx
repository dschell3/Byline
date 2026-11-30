import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Card } from '../components/ui/Card';
import { Table, type Column } from '../components/ui/Table';
import { fetchHome } from '../lib/home';
import {
  amountLabel,
  entrySubline,
  entryTitle,
  fetchPoints,
  piecesLine,
  progressPercent,
  requirementLine,
  type Entry,
  type Points,
} from '../lib/points';
import { formatInstant, viewerTimeZone } from '../lib/time';

// P15, "/points": the member's live total and every ledger row behind it (SCRUM-29).
// The total comes from the API summing the ledger on each load; nothing here caches it.

type State =
  { status: 'loading' } | { status: 'ready'; points: Points | null } | { status: 'error' };

const LABEL = 'm-0 text-meta font-medium text-ink-meta';
const BIG = 'font-serif text-[46px] font-bold leading-[50px] text-ink';

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Card className="!p-6">
      <p className={LABEL}>{label}</p>
      <div className="mt-2 flex flex-col gap-2">{children}</div>
    </Card>
  );
}

export default function MyPointsPage() {
  const [state, setState] = useState<State>({ status: 'loading' });
  // The profile's zone first, then the browser's (SCRUM-15), the same source P14 uses.
  const [timeZone, setTimeZone] = useState(() => viewerTimeZone(null));

  useEffect(() => {
    let current = true;
    fetchHome()
      .then((home) => current && home && setTimeZone(viewerTimeZone(home.timezone)))
      .catch(() => undefined);
    fetchPoints()
      .then((points) => current && setState({ status: 'ready', points }))
      .catch(() => current && setState({ status: 'error' }));
    return () => {
      current = false;
    };
  }, []);

  const columns = useMemo<Column<Entry>[]>(
    () => [
      {
        key: 'earned',
        header: 'Earned',
        render: (entry) => {
          const when = formatInstant(entry.created_at, timeZone);
          return (
            <time dateTime={entry.created_at} title={when.full} className="whitespace-nowrap">
              {when.date}
            </time>
          );
        },
      },
      {
        key: 'for',
        header: 'For',
        render: (entry) => {
          const to =
            entry.submission_id !== null
              ? `/s/${entry.submission_id}`
              : entry.assignment_id !== null
                ? `/a/${entry.assignment_id}`
                : null;
          const subline = entrySubline(entry);
          return (
            <div className="min-w-0">
              {to ? (
                <Link to={to} className="font-semibold text-ink no-underline hover:underline">
                  {entryTitle(entry)}
                </Link>
              ) : (
                <span className="font-semibold text-ink">{entryTitle(entry)}</span>
              )}
              {subline && <p className="m-0 text-meta text-ink-meta">{subline}</p>}
            </div>
          );
        },
      },
      { key: 'by', header: 'Approved by', render: (entry) => entry.awarded_by ?? 'Byline' },
      {
        key: 'points',
        header: 'Points',
        render: (entry) => (
          <span className={entry.amount < 0 ? 'text-status-overdue-text' : ''}>
            {amountLabel(entry.amount)}
          </span>
        ),
      },
    ],
    [timeZone],
  );

  if (state.status === 'loading') return null;
  if (state.status === 'error') {
    return (
      <p role="alert" className="p-8 text-body text-ink">
        Your points could not be loaded. Reload the page to try again.
      </p>
    );
  }
  if (!state.points) {
    return (
      <main className="flex-1 px-4 py-10 lg:px-14">
        <h1 className="m-0 text-page-title">My points</h1>
        <p className="m-0 mt-2 text-body text-ink-body">
          You are not part of an organization yet. Use the invite link your supervisor emailed you.
        </p>
      </main>
    );
  }

  const { points } = state;
  const percent = progressPercent(points);

  return (
    <main className="flex-1 px-4 pb-12 pt-6 lg:px-14 lg:pt-14">
      <Link to="/" className="text-meta text-link">
        Back to My work
      </Link>
      <h1 className="m-0 mt-5 text-page-title tracking-[-0.01em]">My points</h1>
      <p className="m-0 mt-2 max-w-[760px] text-body text-ink-body">
        Every point traces back to a piece of approved work. The total is worked out live from the
        ledger, never stored.
      </p>

      <div className="mt-6 grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <Stat label="Total earned">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className={BIG}>{points.total}</span>
            <span className="text-body text-ink-body">{requirementLine(points)}</span>
          </div>
          {points.requirement !== null ? (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label="Progress to the cohort requirement"
              className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-surface-recessed"
            >
              <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
            </div>
          ) : (
            <p className={LABEL}>
              So we show the total and no progress bar, rather than a bar that means nothing.
            </p>
          )}
        </Stat>
        <Stat label="Approved pieces">
          <span className={BIG}>{points.approved_pieces}</span>
          <p className="m-0 text-body text-ink-body">{piecesLine(points.approved_pieces)}</p>
        </Stat>
      </div>

      <h2 className="m-0 mb-3 mt-8 text-section">Where they came from</h2>
      <Table
        columns={columns}
        rows={points.entries}
        getRowKey={(entry) => String(entry.id)}
        caption="Points, newest first"
        emptyMessage="Nothing earned yet. Approved work shows up here."
      />
      <p className={`${LABEL} mt-4`}>
        Points are yours alone. Byline has no leaderboard and does not rank members against each
        other.
      </p>
    </main>
  );
}
