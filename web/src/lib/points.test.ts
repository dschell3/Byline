import { afterEach, describe, expect, test, vi } from 'vitest';
import { apiFetch } from './auth';
import {
  PointsError,
  amountLabel,
  entrySubline,
  entryTitle,
  fetchPoints,
  piecesLine,
  progressPercent,
  requirementLine,
  type Entry,
} from './points';

vi.mock('./auth', () => ({ apiFetch: vi.fn() }));
afterEach(() => vi.clearAllMocks());

const award: Entry = {
  id: 1,
  amount: 12,
  reason: 'Approved: Wireframes for the volunteer dashboard',
  created_at: '2026-11-20T10:00:00Z',
  kind: 'award',
  assignment_id: 7,
  assignment_title: 'Wireframes for the volunteer dashboard',
  submission_id: 42,
  awarded_by: 'Marguerite Ellis',
  reverses_ledger_id: null,
};

describe('fetchPoints', () => {
  test('returns the body, null without an organization, throws otherwise', async () => {
    const body = { total: 12, approved_pieces: 1, requirement: null, entries: [award] };
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }));
    expect(await fetchPoints()).toEqual(body);
    expect(apiFetch).toHaveBeenCalledWith('/me/points');

    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await fetchPoints()).toBeNull();

    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(null, { status: 500 }));
    await expect(fetchPoints()).rejects.toBeInstanceOf(PointsError);
  });
});

describe('the total card', () => {
  test('says the requirement is not set rather than drawing a bar against nothing', () => {
    expect(requirementLine({ total: 140, requirement: null })).toBe(
      'Requirement not yet set for this cohort.',
    );
    expect(progressPercent({ total: 140, requirement: null })).toBe(0);
  });

  test('reads against the requirement when there is one', () => {
    expect(requirementLine({ total: 140, requirement: 200 })).toBe('of 200 needed · 60 to go');
    expect(progressPercent({ total: 140, requirement: 200 })).toBe(70);
    expect(requirementLine({ total: 230, requirement: 200 })).toBe('of 200 needed · 0 to go');
    expect(progressPercent({ total: 230, requirement: 200 })).toBe(100);
  });

  test('counts approved pieces in words', () => {
    expect(piecesLine(0)).toBe('Nothing approved yet.');
    expect(piecesLine(1)).toBe('It is on your byline.');
    expect(piecesLine(14)).toBe('All of them are on your byline.');
  });
});

describe('a row', () => {
  test('an award on a submission shows its title and no subline', () => {
    expect(entryTitle(award)).toBe('Wireframes for the volunteer dashboard');
    expect(entrySubline(award)).toBe('');
  });

  test('a hand-written award shows its reason as the title', () => {
    const extra = {
      ...award,
      assignment_title: null,
      submission_id: null,
      reason: 'Extra: ran stand-up',
    };
    expect(entryTitle(extra)).toBe('Extra: ran stand-up');
    expect(entrySubline(extra)).toBe('Hand-written award · reason recorded');
  });

  test('penalties and corrections say what they are', () => {
    const penalty: Entry = {
      ...award,
      amount: -3,
      kind: 'penalty',
      reason: 'Late penalty: Wireframes',
    };
    const fix: Entry = {
      ...award,
      amount: 3,
      kind: 'correction',
      reason: 'Correction: deadline extended',
      reverses_ledger_id: 2,
    };
    expect(entrySubline(penalty)).toBe('Late penalty: Wireframes');
    expect(entrySubline(fix)).toBe('Correction: deadline extended');
  });

  test('amounts carry their sign', () => {
    expect(amountLabel(12)).toBe('12');
    expect(amountLabel(-3)).toBe('−3');
    expect(amountLabel(0)).toBe('0');
  });
});
