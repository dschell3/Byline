// SCRUM-29: data and wording for My Points (P15, /points).
import { apiFetch } from './auth';

export type EntryKind = 'award' | 'penalty' | 'correction';

export type Entry = {
  id: number;
  amount: number;
  reason: string;
  created_at: string;
  kind: EntryKind;
  assignment_id: number | null;
  assignment_title: string | null;
  submission_id: number | null;
  awarded_by: string | null;
  reverses_ledger_id: number | null;
};

export type Points = {
  total: number;
  approved_pieces: number;
  // The cohort's completion requirement, or null when none is set.
  requirement: number | null;
  entries: Entry[];
};

export class PointsError extends Error {
  status: number;

  constructor(status: number) {
    super(`GET /me/points failed with ${status}`);
    this.status = status;
  }
}

// null when the person has no organization yet (the API answers 404).
export async function fetchPoints(): Promise<Points | null> {
  const response = await apiFetch('/me/points');
  if (response.status === 404) return null;
  if (!response.ok) throw new PointsError(response.status);
  return response.json();
}

// Under the total: against the requirement when there is one, else the honest line.
export function requirementLine(points: Pick<Points, 'total' | 'requirement'>): string {
  if (points.requirement === null) return 'Requirement not yet set for this cohort.';
  const left = Math.max(points.requirement - points.total, 0);
  return `of ${points.requirement} needed · ${left} to go`;
}

// 0..100, only meaningful when a requirement is set.
export function progressPercent(points: Pick<Points, 'total' | 'requirement'>): number {
  if (!points.requirement) return 0;
  return Math.min(100, Math.max(0, Math.round((points.total / points.requirement) * 100)));
}

export function piecesLine(count: number): string {
  if (count === 0) return 'Nothing approved yet.';
  return count === 1 ? 'It is on your byline.' : 'All of them are on your byline.';
}

// The "For" column: the assignment title when there is one, else the reason itself.
export function entryTitle(entry: Entry): string {
  return entry.assignment_title ?? entry.reason;
}

// The small line under the title. Awards on a submission need none; everything
// else says what the row is so a negative or a reversal is never a surprise.
export function entrySubline(entry: Entry): string {
  if (entry.kind === 'penalty') return entry.reason;
  if (entry.kind === 'correction') return entry.reason;
  if (entry.submission_id === null) return 'Hand-written award · reason recorded';
  return '';
}

// "+12", "−3": the sign is part of the number so a deduction reads at a glance.
export function amountLabel(amount: number): string {
  return amount < 0 ? `−${Math.abs(amount)}` : `${amount}`;
}
