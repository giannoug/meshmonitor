/**
 * Timer triggers on both protocols (#6365): starts overlap (a connect and a
 * save, quick saves), and each reads the triggers before it arms them. However
 * they interleave, a trigger is armed once, from the newest settings, and a
 * disconnect leaves none armed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const cron = vi.hoisted(() => ({ live: [] as string[] }));
vi.mock('./utils/cronScheduler.js', () => ({
  validateCron: () => true,
  scheduleCron: (expression: string) => {
    cron.live.push(expression);
    let stopped = false;
    return {
      stop: () => {
        if (!stopped) cron.live.splice(cron.live.indexOf(expression), 1);
        stopped = true;
      },
    };
  },
}));

import { MeshCoreManager } from './meshcoreManager.js';
import { MeshtasticManager } from './meshtasticManager.js';
import databaseService from '../services/database.js';
import { logger } from '../utils/logger.js';

const settings = databaseService.settings;
const HOURLY = '0 * * * *';
const DAILY = '0 8 * * *';
let n = 0;

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r)); };

/** Holds the first read of `key` until released, as a slow database would. */
function holdRead(key: string): () => void {
  const real = settings.getSettingForSource.bind(settings);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let held = false;
  vi.spyOn(settings, 'getSettingForSource').mockImplementation(async (id, k) => {
    const value = await real(id, k);
    if (k === key && !held) { held = true; await gate; }
    return value;
  });
  return release;
}

interface Rig { start(): Promise<void>; disconnect(): Promise<void> | void; teardown(): Promise<void> | void }

function meshtastic(sourceId: string): Rig {
  const m = new MeshtasticManager(sourceId);
  return {
    start: () => (m as unknown as { startTimerScheduler(): Promise<void> }).startTimerScheduler(),
    disconnect: () => m.userDisconnect(),
    teardown: () => m.stop(),
  };
}
function meshcore(sourceId: string): Rig {
  const m = new MeshCoreManager(sourceId);
  return { start: () => m.startTimerTriggers(), disconnect: () => m.stopTimerTriggers(), teardown: () => m.disconnect() };
}

describe.each([
  { name: 'Meshtastic', make: meshtastic, key: 'timerTriggers' },
  { name: 'MeshCore', make: meshcore, key: 'meshcoreTimerTriggers' },
])('timer triggers: $name', ({ make, key }) => {
  let sourceId: string;
  let rig: Rig;
  const save = (cronExpression: string, enabled = true) => settings.setSourceSetting(sourceId, key, JSON.stringify([
    { id: 'a', name: 'a', enabled, scheduleType: 'cron', cronExpression, responseType: 'text', response: 'x', channel: 0 },
  ]));

  beforeEach(async () => {
    for (const k of ['debug', 'info', 'warn', 'error'] as const) vi.spyOn(logger, k).mockImplementation(() => undefined);
    cron.live.length = 0;
    sourceId = `timer-life-${++n}`;
    rig = make(sourceId);
    await save(HOURLY);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rig.disconnect();
  });

  it('a connect and saves at once arm each trigger once', async () => {
    await Promise.all([rig.start(), rig.start(), rig.start()]);
    expect(cron.live).toEqual([HOURLY]);
    await rig.disconnect();
    expect(cron.live).toEqual([]);
  });

  it.each([
    ['changes the schedule', () => save(DAILY), [DAILY]],
    ['turns the trigger off', () => save(HOURLY, false), []],
  ])('a save that %s wins over a connect that is still reading', async (_what, change, armed) => {
    const release = holdRead(key);
    const connect = rig.start();
    await flush();
    await change();
    await rig.start();
    release();
    await connect;
    expect(cron.live).toEqual(armed);
  });

  it('a disconnect while a start is still reading leaves nothing armed', async () => {
    const release = holdRead(key);
    const connect = rig.start();
    await flush();
    await rig.disconnect();
    release();
    await connect;
    expect(cron.live).toEqual([]);
  });

  // A disabled, edited or deleted source: its manager goes, and its triggers with it.
  it('a source that is torn down leaves nothing armed', async () => {
    await rig.start();
    expect(cron.live).toEqual([HOURLY]);
    await rig.teardown();
    expect(cron.live).toEqual([]);
  });

  it('a teardown while a start is still reading leaves nothing armed', async () => {
    const release = holdRead(key);
    const connect = rig.start();
    await flush();
    await rig.teardown();
    release();
    await connect;
    expect(cron.live).toEqual([]);
  });
});
