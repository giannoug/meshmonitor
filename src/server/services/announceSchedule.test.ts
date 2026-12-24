/**
 * Where a save and a connect put the next interval announcement (#6365). The
 * lifecycle on both protocols is in `../announceLifecycle.bothProtocols.test.ts`.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../services/database.js', () => ({ default: { settings: {} } }));

import {
  CONNECT_CATCH_UP_DELAY_MS,
  announceFirstTickAfterConnectMs,
  announceFirstTickAfterSaveMs,
} from './announceSchedule.js';

const HOUR = 60 * 60 * 1000;
const now = 1_000_000_000_000;

describe('announceFirstTickAfterSaveMs', () => {
  it('is one interval when nothing is planned, whatever the last announcement', () => {
    expect(announceFirstTickAfterSaveMs(null, now - 2 * HOUR, 6 * HOUR, now)).toBe(6 * HOUR);
    expect(announceFirstTickAfterSaveMs(null, null, 6 * HOUR, now)).toBe(6 * HOUR);
  });

  it('keeps the planned time when last + interval is earlier, due, overdue or missing', () => {
    const planned = now + 5 * HOUR;
    expect(announceFirstTickAfterSaveMs(planned, now - 6 * HOUR + 1, 6 * HOUR, now)).toBe(5 * HOUR);
    expect(announceFirstTickAfterSaveMs(planned, now - 8 * HOUR, 6 * HOUR, now)).toBe(5 * HOUR);
    expect(announceFirstTickAfterSaveMs(planned, null, 6 * HOUR, now)).toBe(5 * HOUR);
  });

  it('moves to last + interval when that is later than the planned time', () => {
    expect(announceFirstTickAfterSaveMs(now + HOUR, now - 2 * HOUR, 6 * HOUR, now)).toBe(4 * HOUR);
  });

  it('caps last + interval at one interval from now (a last announcement stamped in the future)', () => {
    expect(announceFirstTickAfterSaveMs(now + HOUR, now + 10 * HOUR, 6 * HOUR, now)).toBe(6 * HOUR);
  });

  // Past 2^31 ms a timer fires at once, so the save itself would send.
  it('takes a planned time further off than any interval allows for a wrong one (a clock that moved, a bad stored value)', () => {
    expect(announceFirstTickAfterSaveMs(now + 30 * 24 * HOUR, null, 6 * HOUR, now)).toBe(6 * HOUR);
    expect(announceFirstTickAfterSaveMs(now + 30 * 24 * HOUR, now - HOUR, 6 * HOUR, now)).toBe(6 * HOUR);
  });

  it('keeps the wait of the longest interval when a save shortens it', () => {
    expect(announceFirstTickAfterSaveMs(now + 168 * HOUR, null, 6 * HOUR, now)).toBe(168 * HOUR);
  });

  it('never sends at the save for a planned time already passed', () => {
    expect(announceFirstTickAfterSaveMs(now - 5, null, 6 * HOUR, now)).toBe(CONNECT_CATCH_UP_DELAY_MS);
  });
});

describe('announceFirstTickAfterConnectMs', () => {
  it('is one interval for a source that never announced and has nothing planned', () => {
    expect(announceFirstTickAfterConnectMs(null, null, 6 * HOUR, now)).toBe(6 * HOUR);
  });

  it('is the later of the planned time and last + interval', () => {
    expect(announceFirstTickAfterConnectMs(null, now - 2 * HOUR, 6 * HOUR, now)).toBe(4 * HOUR);
    expect(announceFirstTickAfterConnectMs(now + 5 * HOUR, now - 2 * HOUR, 6 * HOUR, now)).toBe(5 * HOUR);
    expect(announceFirstTickAfterConnectMs(now - HOUR, now - 2 * HOUR, 6 * HOUR, now)).toBe(4 * HOUR);
  });

  it('is the catch-up delay when the time passed or is closer than that', () => {
    expect(announceFirstTickAfterConnectMs(null, now - 60 * HOUR, 6 * HOUR, now)).toBe(CONNECT_CATCH_UP_DELAY_MS);
    expect(announceFirstTickAfterConnectMs(now + 1, null, 6 * HOUR, now)).toBe(CONNECT_CATCH_UP_DELAY_MS);
  });

  it('is never more than one interval away, whatever the stored times', () => {
    expect(announceFirstTickAfterConnectMs(now + 100 * HOUR, null, 6 * HOUR, now)).toBe(6 * HOUR);
    expect(announceFirstTickAfterConnectMs(null, now + 100 * HOUR, 6 * HOUR, now)).toBe(6 * HOUR);
  });
});
