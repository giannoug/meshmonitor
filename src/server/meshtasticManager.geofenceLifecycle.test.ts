/**
 * Geofence "while inside" timers (#6365): starts overlap (a connect and a save,
 * quick saves), and each reads the triggers and the nodes before it arms them.
 * However they interleave, a trigger has one timer, from the newest settings,
 * and a disconnect or a teardown leaves none.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MeshtasticManager } from './meshtasticManager.js';
import databaseService from '../services/database.js';
import { logger } from '../utils/logger.js';

const settings = databaseService.settings;
const KEY = 'geofenceTriggers';
const MIN = 60_000;
let n = 0;

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r)); };

/** Holds the first read of the triggers until released, as a slow database would. */
function holdRead(): () => void {
  const real = settings.getSettingForSource.bind(settings);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let held = false;
  vi.spyOn(settings, 'getSettingForSource').mockImplementation(async (id, k) => {
    const value = await real(id, k);
    if (k === KEY && !held) { held = true; await gate; }
    return value;
  });
  return release;
}

describe('geofence "while inside" timers', () => {
  let sourceId: string;
  let manager: MeshtasticManager;
  let live: Map<unknown, number>;
  const armed = () => [...live.values()];
  const start = () => (manager as unknown as { initGeofenceEngine(): Promise<void> }).initGeofenceEngine();
  const save = (minutes: number, enabled = true) => settings.setSourceSetting(sourceId, KEY, JSON.stringify([{
    id: 'geo', name: 'geo', enabled, shape: { type: 'circle', center: { lat: 26, lng: -80 }, radiusKm: 1 },
    event: 'while_inside', whileInsideIntervalMinutes: minutes, nodeFilter: { type: 'all' },
    responseType: 'text', response: 'x', channel: 'none',
  }]));

  beforeEach(async () => {
    for (const k of ['debug', 'info', 'warn', 'error'] as const) vi.spyOn(logger, k).mockImplementation(() => undefined);
    sourceId = `geofence-life-${++n}`;
    manager = new MeshtasticManager(sourceId);
    await save(5);
    live = new Map();
    const { setInterval: realSet, clearInterval: realClear } = globalThis;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms: number) => {
      const timer = realSet(fn, ms);
      live.set(timer, ms);
      return timer;
    }) as unknown as typeof setInterval);
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(((timer: NodeJS.Timeout) => {
      live.delete(timer);
      realClear(timer);
    }) as unknown as typeof clearInterval);
  });
  afterEach(async () => {
    await manager.stop();
    for (const timer of live.keys()) clearInterval(timer as NodeJS.Timeout);
    vi.restoreAllMocks();
  });

  it('a connect and quick saves at once arm each trigger once', async () => {
    await Promise.all([start(), start(), start()]);
    expect(armed()).toEqual([5 * MIN]);
  });

  it.each([
    ['changes the interval', () => save(10), [10 * MIN]],
    ['turns the trigger off', () => save(5, false), []],
  ])('a save that %s wins over a connect that is still reading', async (_what, change, expected) => {
    const release = holdRead();
    const connect = start();
    await flush();
    await change();
    await start();
    release();
    await connect;
    expect(armed()).toEqual(expected);
  });

  it.each([
    ['disconnect', () => manager.userDisconnect()],
    ['teardown', () => manager.stop()],
  ])('a %s leaves nothing armed, also while a start is still reading', async (_what, end) => {
    await start();
    expect(armed()).toEqual([5 * MIN]);
    await end();
    expect(armed()).toEqual([]);

    const release = holdRead();
    const connect = start();
    await flush();
    await end();
    release();
    await connect;
    expect(armed()).toEqual([]);
  });

  it('a new start after a disconnect arms the trigger again', async () => {
    await start();
    await manager.userDisconnect();
    await start();
    expect(armed()).toEqual([5 * MIN]);
  });
});
