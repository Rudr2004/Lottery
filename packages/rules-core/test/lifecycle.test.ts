import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DRAW_STATUSES,
  canDeleteDraw,
  canEditDrawConfig,
  canEditSchedule,
  canSell,
  nextDrawState,
  statusRank,
  validateSchedule,
  type DrawEvent,
  type DrawSchedule,
  type DrawStatus,
} from '../src/lifecycle';

const MIN = 60_000;
// 2026-12-29 08:00 / 12:50 / 13:00 in Santo Domingo (UTC−4) = 12:00 / 16:50 / 17:00 UTC.
const schedule: DrawSchedule = {
  openAt: Date.UTC(2026, 11, 29, 12, 0),
  cutoffAt: Date.UTC(2026, 11, 29, 16, 50),
  drawAt: Date.UTC(2026, 11, 29, 17, 0),
};
/** Times around the schedule, with the exact boundaries drawn often. */
const nowArb = fc.oneof(
  fc.integer({ min: schedule.openAt - 10 * MIN, max: schedule.drawAt + 10 * MIN }),
  fc.constantFrom(schedule.openAt - 1, schedule.openAt, schedule.cutoffAt - 1, schedule.cutoffAt, schedule.cutoffAt + 1),
);
const EVENTS: DrawEvent[] = ['OPEN', 'CLOSE', 'ENTER_RESULTS', 'CORRECT_RESULTS'];

describe('validateSchedule (D-2)', () => {
  it('accepts open < cutoff ≤ draw, including cutoff = draw', () => {
    expect(validateSchedule(schedule).ok).toBe(true);
    expect(validateSchedule({ ...schedule, drawAt: schedule.cutoffAt }).ok).toBe(true);
  });

  it('rejects open = cutoff, cutoff > draw, and non-integer instants', () => {
    expect(validateSchedule({ ...schedule, openAt: schedule.cutoffAt })).toEqual({ ok: false, error: 'INVALID_SCHEDULE' });
    expect(validateSchedule({ ...schedule, drawAt: schedule.cutoffAt - 1 })).toEqual({ ok: false, error: 'INVALID_SCHEDULE' });
    expect(validateSchedule({ ...schedule, openAt: Number.NaN })).toEqual({ ok: false, error: 'INVALID_SCHEDULE' });
  });
});

describe('canSell (D-3)', () => {
  const open = { status: 'OPEN' as const, schedule };

  it('accepts at open_at and one millisecond before the cut-off', () => {
    expect(canSell(open, schedule.openAt).ok).toBe(true);
    expect(canSell(open, schedule.cutoffAt - 1).ok).toBe(true);
  });

  it('rejects exactly at the cut-off, and after it', () => {
    expect(canSell(open, schedule.cutoffAt)).toEqual({ ok: false, error: 'CUTOFF_PASSED' });
    expect(canSell(open, schedule.cutoffAt + MIN)).toEqual({ ok: false, error: 'CUTOFF_PASSED' });
  });

  it('rejects before open_at', () => {
    expect(canSell(open, schedule.openAt - 1)).toEqual({ ok: false, error: 'DRAW_NOT_OPEN' });
  });

  it('rejects when the status is not OPEN, even inside the sale window', () => {
    for (const status of ['DRAFT', 'CLOSED', 'RESULTS_ENTERED'] as const) {
      expect(canSell({ status, schedule }, schedule.openAt + MIN)).toEqual({ ok: false, error: 'DRAW_NOT_OPEN' });
    }
  });

  it('property: accepted ⇔ status OPEN and open_at ≤ now < cutoff_at', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...DRAW_STATUSES), nowArb, (status, now) => {
        const expected = status === 'OPEN' && schedule.openAt <= now && now < schedule.cutoffAt;
        expect(canSell({ status, schedule }, now).ok).toBe(expected);
      }),
      { numRuns: 5000 },
    );
  });
});

describe('canEditDrawConfig (P-8, D-4)', () => {
  it('allows edits only in DRAFT', () => {
    expect(canEditDrawConfig('DRAFT').ok).toBe(true);
    for (const status of ['OPEN', 'CLOSED', 'RESULTS_ENTERED'] as const) {
      expect(canEditDrawConfig(status)).toEqual({ ok: false, error: 'PAYOUTS_LOCKED' });
    }
  });
});

describe('canDeleteDraw (D-9)', () => {
  it('allows deleting only a DRAFT draw', () => {
    expect(canDeleteDraw('DRAFT').ok).toBe(true);
    for (const status of ['OPEN', 'CLOSED', 'RESULTS_ENTERED'] as const) {
      expect(canDeleteDraw(status)).toEqual({ ok: false, error: 'DRAW_NOT_DELETABLE' });
    }
  });
});

describe('canEditSchedule (D-8)', () => {
  const moved: DrawSchedule = { openAt: schedule.openAt - 2 * 60 * MIN, cutoffAt: schedule.cutoffAt + 60 * MIN, drawAt: schedule.drawAt + 60 * MIN };
  const draw = (status: DrawStatus) => ({ status, schedule });

  it('DRAFT: any valid schedule, at any time', () => {
    expect(canEditSchedule(draw('DRAFT'), moved, schedule.cutoffAt + MIN).ok).toBe(true);
    expect(canEditSchedule(draw('DRAFT'), { ...moved, cutoffAt: moved.openAt }, 0)).toEqual({ ok: false, error: 'INVALID_SCHEDULE' });
  });

  it('OPEN before its opening time: earlier, later, or opening now; cut-off may be extended or shortened', () => {
    const before = schedule.openAt - MIN;
    expect(canEditSchedule(draw('OPEN'), moved, before).ok).toBe(true);
    expect(canEditSchedule(draw('OPEN'), { ...schedule, openAt: before }, before).ok).toBe(true);
    expect(canEditSchedule(draw('OPEN'), { ...schedule, cutoffAt: schedule.openAt + MIN, drawAt: schedule.openAt + MIN }, before).ok).toBe(true);
  });

  it('OPEN before its opening time: the new schedule must be valid and its cut-off in the future', () => {
    const before = schedule.openAt - MIN;
    expect(canEditSchedule(draw('OPEN'), { ...schedule, drawAt: schedule.cutoffAt - 1 }, before)).toEqual({ ok: false, error: 'INVALID_SCHEDULE' });
    expect(canEditSchedule(draw('OPEN'), { openAt: before - 2 * MIN, cutoffAt: before, drawAt: before + MIN }, before)).toEqual({ ok: false, error: 'CUTOFF_PASSED' });
    expect(canEditSchedule(draw('OPEN'), { openAt: before - 2 * MIN, cutoffAt: before + 1, drawAt: before + MIN }, before).ok).toBe(true);
  });

  it('locked from the opening time on (exactly at open_at included), and in CLOSED and RESULTS_ENTERED', () => {
    expect(canEditSchedule(draw('OPEN'), moved, schedule.openAt)).toEqual({ ok: false, error: 'SCHEDULE_LOCKED' });
    expect(canEditSchedule(draw('OPEN'), moved, schedule.openAt - 1).ok).toBe(true);
    for (const status of ['CLOSED', 'RESULTS_ENTERED'] as const) {
      expect(canEditSchedule(draw(status), moved, schedule.openAt - MIN)).toEqual({ ok: false, error: 'SCHEDULE_LOCKED' });
    }
  });

  it('property: once sales could have started (now ≥ open_at), no OPEN draw schedule can change', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 10 * 24 * 60 }), fc.integer({ min: -600, max: 600 }), fc.integer({ min: 1, max: 600 }), (afterMin, shift, len) => {
        const now = schedule.openAt + afterMin * MIN;
        const next = { openAt: now + shift * MIN, cutoffAt: now + (shift + len) * MIN, drawAt: now + (shift + len + 10) * MIN };
        return canEditSchedule(draw('OPEN'), next, now).ok === false;
      }),
    );
  });
});

describe('nextDrawState (D-1, D-4, D-5, D-6)', () => {
  const before = schedule.cutoffAt - MIN;
  const after = schedule.cutoffAt;
  const ctx = (status: DrawStatus, now: number, anyTicketPaid = false) => ({ status, schedule, now, anyTicketPaid });

  // Full transition table: every state × event, before and after the cut-off.
  const table: [DrawStatus, DrawEvent, number, boolean, string][] = [
    ['DRAFT', 'OPEN', before, false, 'OPEN'],
    ['DRAFT', 'OPEN', after, false, 'CUTOFF_PASSED'],
    ['DRAFT', 'CLOSE', before, false, 'INVALID_STATE_TRANSITION'],
    ['DRAFT', 'ENTER_RESULTS', after, false, 'RESULTS_NOT_ALLOWED_YET'],
    ['DRAFT', 'CORRECT_RESULTS', after, false, 'INVALID_STATE_TRANSITION'],
    ['OPEN', 'OPEN', before, false, 'INVALID_STATE_TRANSITION'],
    ['OPEN', 'CLOSE', before, false, 'CLOSED'], // close early
    ['OPEN', 'CLOSE', after, false, 'CLOSED'],
    ['OPEN', 'ENTER_RESULTS', before, false, 'RESULTS_NOT_ALLOWED_YET'],
    ['OPEN', 'ENTER_RESULTS', after, false, 'RESULTS_ENTERED'], // Q8: via CLOSED
    ['OPEN', 'CORRECT_RESULTS', after, false, 'INVALID_STATE_TRANSITION'],
    ['CLOSED', 'OPEN', before, false, 'INVALID_STATE_TRANSITION'],
    ['CLOSED', 'CLOSE', before, false, 'INVALID_STATE_TRANSITION'],
    ['CLOSED', 'ENTER_RESULTS', before, false, 'RESULTS_ENTERED'], // closed early: results allowed
    ['CLOSED', 'CORRECT_RESULTS', after, false, 'INVALID_STATE_TRANSITION'],
    ['RESULTS_ENTERED', 'OPEN', after, false, 'INVALID_STATE_TRANSITION'],
    ['RESULTS_ENTERED', 'CLOSE', after, false, 'INVALID_STATE_TRANSITION'],
    ['RESULTS_ENTERED', 'ENTER_RESULTS', after, false, 'INVALID_STATE_TRANSITION'],
    ['RESULTS_ENTERED', 'CORRECT_RESULTS', after, false, 'RESULTS_ENTERED'],
    ['RESULTS_ENTERED', 'CORRECT_RESULTS', after, true, 'RESULTS_LOCKED_PAID'],
  ];

  it.each(table)('%s + %s (now=%s, paid=%s) → %s', (status, event, now, paid, expected) => {
    const result = nextDrawState(ctx(status, now, paid), event);
    expect(result.ok ? result.value.status : result.error).toBe(expected);
  });

  it('entering results on an OPEN draw after the cut-off passes through CLOSED', () => {
    expect(nextDrawState(ctx('OPEN', after), 'ENTER_RESULTS')).toEqual({ ok: true, value: { status: 'RESULTS_ENTERED', path: ['CLOSED', 'RESULTS_ENTERED'] } });
  });

  it('property: the status never moves backwards and each path step moves forward (I-6)', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(...DRAW_STATUSES),
        fc.constantFrom(...EVENTS),
        nowArb,
        fc.boolean(),
        (status, event, now, anyTicketPaid) => {
          const result = nextDrawState({ status, schedule, now, anyTicketPaid }, event);
          if (!result.ok) return;
          expect(statusRank(result.value.status)).toBeGreaterThanOrEqual(statusRank(status));
          let previous = statusRank(status);
          for (const step of result.value.path) {
            expect(statusRank(step)).toBe(previous + 1);
            previous = statusRank(step);
          }
          expect(previous).toBe(statusRank(result.value.status));
        },
      ),
      { numRuns: 5000 },
    );
  });

  it('property: any sequence of events only ever moves forward (I-6)', async () => {
    await fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom(...EVENTS), fc.boolean(), fc.boolean()), { maxLength: 30 }), (steps) => {
        let status: DrawStatus = 'DRAFT';
        for (const [event, late, paid] of steps) {
          const result = nextDrawState({ status, schedule, now: late ? after : before, anyTicketPaid: paid }, event);
          if (result.ok) {
            expect(statusRank(result.value.status)).toBeGreaterThanOrEqual(statusRank(status));
            status = result.value.status;
          }
        }
      }),
    );
  });
});
