import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTERS,
  decisionMessage,
  emptyMessage,
  isLate,
  nextAfterDecision,
  queueQuery,
  stepThrough,
  trailOf,
  waitingFor,
  type QueueRow,
} from './reviewQueue';

const NOW = new Date('2026-11-10T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;

describe('waitingFor', () => {
  it('counts minutes, hours, then days', () => {
    expect(waitingFor(ago(5 * 60_000), NOW)).toBe('5 minutes');
    expect(waitingFor(ago(3 * HOUR), NOW)).toBe('3 hours');
    expect(waitingFor(ago(26 * HOUR), NOW)).toBe('1 day');
    expect(waitingFor(ago(72 * HOUR), NOW)).toBe('3 days');
  });
  it('says at least one minute, and never goes negative', () => {
    expect(waitingFor(ago(5_000), NOW)).toBe('1 minute');
    expect(waitingFor(ago(-HOUR), NOW)).toBe('1 minute');
  });
});

describe('isLate', () => {
  it('is true from two days', () => {
    expect(isLate(ago(47 * HOUR), NOW)).toBe(false);
    expect(isLate(ago(48 * HOUR), NOW)).toBe(true);
  });
});

describe('queueQuery', () => {
  it('always sends the status and leaves empty filters out', () => {
    expect(queueQuery(DEFAULT_FILTERS)).toBe('status=submitted');
  });
  it('adds the chosen filters', () => {
    expect(queueQuery({ status: 'all', team: '2', cohort: '', assignment: '9' })).toBe(
      'status=all&team_id=2&assignment_id=9',
    );
  });
});

describe('emptyMessage', () => {
  it('celebrates an empty default queue', () => {
    expect(emptyMessage(DEFAULT_FILTERS).title).toBe('You have reviewed everything');
  });
  it('points back at the filters when one is set', () => {
    expect(emptyMessage({ ...DEFAULT_FILTERS, team: '2' }).title).toBe(
      'Nothing matches these filters',
    );
    expect(emptyMessage({ ...DEFAULT_FILTERS, status: 'approved' }).title).toBe(
      'Nothing matches these filters',
    );
  });
});

// SCRUM-25
describe('trailOf', () => {
  it('keeps the order the queue showed and the filters behind it', () => {
    const row = (id: number) => ({ submission_id: id }) as QueueRow;
    const filters = { ...DEFAULT_FILTERS, team: '3' };
    const queue = {
      rows: [row(7), row(3), row(9)],
      filters: { teams: [], cohorts: [], assignments: [] },
    };
    expect(trailOf(queue, filters)).toEqual({ ids: [7, 3, 9], filters });
  });
});

describe('stepThrough', () => {
  const ids = [7, 3, 9];
  it('moves one step either way', () => {
    expect(stepThrough(ids, 3, 1)).toBe(9);
    expect(stepThrough(ids, 3, -1)).toBe(7);
  });
  it('stops at the ends', () => {
    expect(stepThrough(ids, 9, 1)).toBeNull();
    expect(stepThrough(ids, 7, -1)).toBeNull();
  });
  it('starts at the top when the current one is not in the queue', () => {
    expect(stepThrough(ids, 42, 1)).toBe(7);
    expect(stepThrough([], 42, 1)).toBeNull();
  });
});

describe('nextAfterDecision', () => {
  it('goes to the next one in the order being walked', () => {
    expect(nextAfterDecision([1, 2, 3, 4], 2, [1, 3, 4])).toBe(3);
  });
  it('skips ones someone else decided meanwhile', () => {
    expect(nextAfterDecision([1, 2, 3, 4], 2, [1, 4])).toBe(4);
  });
  it('ignores the one just decided even if the queue still lists it', () => {
    expect(nextAfterDecision([1, 2, 3], 2, [1, 2, 3])).toBe(3);
  });
  it('comes back for skipped or newly handed-in work at the end', () => {
    expect(nextAfterDecision([1, 2, 3], 3, [1, 5])).toBe(1);
    expect(nextAfterDecision([1, 2, 3], 3, [5])).toBe(5);
  });
  it('is null when nothing is left', () => {
    expect(nextAfterDecision([1, 2], 2, [])).toBeNull();
    expect(nextAfterDecision([2], 2, [2])).toBeNull();
  });
  it('clears twenty in a row, oldest first', () => {
    let ids = Array.from({ length: 20 }, (_, i) => i + 1);
    const cleared: number[] = [];
    let current: number | null = ids[0];
    while (current !== null) {
      cleared.push(current);
      const fresh: number[] = ids.filter((id) => id !== current);
      current = nextAfterDecision(ids, current, fresh);
      ids = fresh;
    }
    expect(cleared).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});

describe('decisionMessage', () => {
  it('says what was decided and for whom', () => {
    expect(decisionMessage('approved', 'Amara Okafor', 'Wireframes')).toBe(
      "Approved Amara Okafor's Wireframes.",
    );
    expect(decisionMessage('changes_requested', 'Amara Okafor', 'Wireframes')).toBe(
      'Asked Amara Okafor for changes on Wireframes.',
    );
  });
});
