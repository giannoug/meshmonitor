/**
 * Auto-announce timing for both protocols (#6365), against the real settings
 * store: when the next announcement goes out after a connect, a reconnect, a
 * restart and a save, and what overlapping starts do.
 *
 * Rules: the next interval announcement is the stored last one + interval. If
 * that passed while the source was away it goes 30 s after the connect. Never
 * more than one per interval per source. A save sends nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MeshCoreManager } from './meshcoreManager.js';
import { AutoAnnounceService } from './services/autoAnnounceService.js';
import type { AnnounceStartReason } from './services/announceSchedule.js';
import databaseService from '../services/database.js';
import { logger } from '../utils/logger.js';

const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;
const T0 = Date.UTC(2026, 0, 1);
const settings = databaseService.settings;
let n = 0;

interface Rig {
  sourceId: string;
  /** Times (ms since T0) at which an announcement was sent. */
  sent: number[];
  start(reason?: AnnounceStartReason): Promise<void>;
  /** The source's disconnect. */
  stop(): void;
  /** The link is down (or up again) without a stop. */
  link(up: boolean): void;
  /** Sends go out but fail before their time is stored. */
  failSends(): void;
  /** The same source in a new process: nothing in memory. */
  restart(): Rig;
  set(key: KeyName, value: string): Promise<void>;
}
type KeyName = 'enabled' | 'useSchedule' | 'hours' | 'onStart' | 'last';
type Keys = Record<KeyName, string>;

const MT: Keys = {
  enabled: 'autoAnnounceEnabled', useSchedule: 'autoAnnounceUseSchedule', hours: 'autoAnnounceIntervalHours',
  onStart: 'autoAnnounceOnStart', last: 'lastAnnouncementTime',
};
const MC: Keys = {
  enabled: 'meshcoreAutoAnnounceEnabled', useSchedule: 'meshcoreAutoAnnounceUseSchedule', hours: 'meshcoreAutoAnnounceIntervalHours',
  onStart: 'meshcoreAutoAnnounceOnStart', last: 'meshcoreAutoAnnounceLastRunAt',
};
const live: Rig[] = [];

function meshtastic(sourceId: string): Rig {
  let up = true;
  let failing = false;
  const svc = new AutoAnnounceService({ sourceId, isDeviceConnected: () => up, canTransmit: () => true } as never);
  const sent: number[] = [];
  vi.spyOn(svc, 'sendAutoAnnouncement').mockImplementation(async () => {
    sent.push(Date.now() - T0);
    if (failing) throw new Error('link lost');
    await settings.setSourceSetting(sourceId, MT.last, String(Date.now()));
  });
  return track({
    sourceId, sent, start: (r) => svc.startAnnounceScheduler(r), stop: () => svc.stop(),
    link: (v) => { up = v; }, failSends: () => { failing = true; },
    restart: () => meshtastic(sourceId), set: (k, v) => settings.setSourceSetting(sourceId, MT[k], v),
  });
}

function meshcore(sourceId: string): Rig {
  const m = new MeshCoreManager(sourceId);
  const state = m as unknown as { connected: boolean };
  state.connected = true;
  let failing = false;
  const sent: number[] = [];
  vi.spyOn(m, 'runAutoAnnounceCycle').mockImplementation(async () => {
    sent.push(Date.now() - T0);
    if (failing) throw new Error('link lost');
    await settings.setSourceSetting(sourceId, MC.last, String(Date.now()));
    return { sent: 1, total: 1 };
  });
  return track({
    sourceId, sent, start: (r) => m.startAutoAnnounce(r), stop: () => m.stopAutoAnnounce(),
    link: (v) => { state.connected = v; }, failSends: () => { failing = true; },
    restart: () => meshcore(sourceId), set: (k, v) => settings.setSourceSetting(sourceId, MC[k], v),
  });
}
const track = (r: Rig) => { live.push(r); return r; };

/** Lets the settings reads and the sends they lead to finish; moves no fake time. */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r)); };
const wait = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); await settle(); };

/** Holds the first read of `key` until released, as a slow database would. */
function holdRead(key: string): { release: () => void } {
  const real = settings.getSettingForSource.bind(settings);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let held = false;
  vi.spyOn(settings, 'getSettingForSource').mockImplementation(async (id, k) => {
    const v = await real(id, k);
    if (k === key && !held) { held = true; await gate; }
    return v;
  });
  return { release };
}

describe.each([
  { name: 'Meshtastic', make: meshtastic, keys: MT, onStartDelay: 30 * S },
  { name: 'MeshCore', make: meshcore, keys: MC, onStartDelay: 2500 },
])('auto-announce lifecycle: $name', ({ make, keys, onStartDelay }) => {
  async function rig(opts: Partial<Keys> = {}): Promise<Rig> {
    const r = make(`announce-life-${++n}`);
    const all: Partial<Keys> = { enabled: 'true', useSchedule: 'false', hours: '6', onStart: 'false', ...opts };
    for (const [k, v] of Object.entries(all)) await r.set(k as KeyName, v);
    return r;
  }

  beforeEach(() => {
    for (const k of ['debug', 'info', 'warn', 'error'] as const) vi.spyOn(logger, k).mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    live.splice(0).forEach((r) => r.stop());
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('overlapping starts', () => {
    it('a connect and a save at once announce once per interval', async () => {
      const r = await rig();
      await Promise.all([r.start('startup'), r.start('settingsSaved')]);
      await wait(6 * H + MIN);
      expect(r.sent).toHaveLength(1);
      await wait(6 * H);
      expect(r.sent).toHaveLength(2);
    });

    it('a save that turns it off while a connect is still reading leaves nothing armed', async () => {
      const r = await rig();
      const { release } = holdRead(keys.hours);
      const connect = r.start('startup');
      await settle();
      await r.set('enabled', 'false');
      await r.start('settingsSaved');
      release();
      await connect;
      await wait(24 * H);
      expect(r.sent).toEqual([]);
    });

    it('a disconnect while a connect is still reading leaves nothing armed', async () => {
      const r = await rig({ onStart: 'true' });
      const { release } = holdRead(keys.hours);
      const connect = r.start('startup');
      await settle();
      r.stop();
      release();
      await connect;
      await wait(24 * H);
      expect(r.sent).toEqual([]);
    });

    it('a save that overtakes a connect keeps the Announce on Start announcement', async () => {
      const r = await rig({ onStart: 'true' });
      const { release } = holdRead(keys.hours);
      const connect = r.start('startup');
      await settle();
      await r.start('settingsSaved');
      release();
      await connect;
      await wait(MIN);
      expect(r.sent).toEqual([onStartDelay]);
    });

    it('repeated saves at once do not push the next announcement out', async () => {
      const r = await rig();
      await r.start('startup'); // due at 6 h
      await wait(5 * H);
      await Promise.all(Array.from({ length: 5 }, () => r.start('settingsSaved')));
      await wait(1 * H - 1);
      expect(r.sent).toEqual([]);
      await wait(1);
      expect(r.sent).toHaveLength(1);
      await wait(6 * H);
      expect(r.sent).toHaveLength(2);
    });
  });

  describe('a link that drops', () => {
    it('more often than the interval still announces once per interval', async () => {
      const r = await rig();
      await r.start('startup');
      for (let i = 0; i < 10; i++) { // 50 h of a link that drops every 5 h
        await wait(5 * H);
        r.stop();
        await r.start('startup');
      }
      expect(r.sent.length).toBeGreaterThanOrEqual(7);
      expect(r.sent.length).toBeLessThanOrEqual(8);
      for (let i = 1; i < r.sent.length; i++) expect(r.sent[i] - r.sent[i - 1]).toBeGreaterThanOrEqual(6 * H);
    });

    it('every minute sends at most one per interval', async () => {
      const r = await rig({ last: String(T0 - 24 * H) });
      await r.start('startup');
      for (let i = 0; i < 12 * 60; i++) {
        await vi.advanceTimersByTimeAsync(MIN);
        await new Promise<void>((x) => setImmediate(x));
        r.stop();
        await r.start('startup');
      }
      expect(r.sent[0]).toBe(30 * S);
      expect(r.sent).toHaveLength(2);
      expect(r.sent[1] - r.sent[0]).toBeGreaterThanOrEqual(6 * H);
    });

    it('sends an overdue announcement 30 s after the connect, once', async () => {
      const r = await rig({ last: String(T0 - 10 * H) });
      await r.start('startup');
      await wait(30 * S - 1);
      expect(r.sent).toEqual([]);
      await wait(1);
      expect(r.sent).toEqual([30 * S]);
      await wait(6 * H - MIN);
      expect(r.sent).toHaveLength(1);
      await wait(MIN);
      expect(r.sent).toHaveLength(2);
    });

    it('a planned time that passed while away goes 30 s after the reconnect', async () => {
      const r = await rig(); // never announced: due 6 h after the first connect
      await r.start('startup');
      await wait(H);
      r.stop();
      await wait(8 * H);
      expect(r.sent).toEqual([]);
      await r.start('startup');
      await wait(MIN);
      expect(r.sent).toEqual([9 * H + 30 * S]);
    });

    it('an announcement due while the link was down goes 30 s after the reconnect', async () => {
      const r = await rig();
      await r.start('startup'); // due at 6 h
      await wait(5 * H);
      r.link(false);
      await wait(2 * H);
      expect(r.sent).toEqual([]);
      r.link(true);
      await r.start('startup');
      await wait(MIN);
      expect(r.sent).toEqual([7 * H + 30 * S]);
    });

    it('an announcement that failed is not tried again on every reconnect', async () => {
      const r = await rig();
      r.failSends();
      await r.start('startup'); // due at 6 h
      await wait(6 * H);
      expect(r.sent).toHaveLength(1);
      for (let i = 0; i < 10; i++) {
        r.stop();
        await r.start('startup');
        await wait(MIN);
      }
      const after = r.restart();
      await after.start('startup');
      await wait(MIN);
      expect([...r.sent, ...after.sent]).toHaveLength(1);
    });

    it('turned off after a missed one and on again, it waits a full interval', async () => {
      const r = await rig();
      await r.start('startup');
      r.link(false);
      await wait(7 * H); // missed the one at 6 h
      await r.set('enabled', 'false');
      await r.start('settingsSaved');
      await r.set('enabled', 'true');
      await r.start('settingsSaved'); // due at 13 h
      r.link(true);
      await r.start('startup');
      await wait(6 * H - 1);
      expect(r.sent).toEqual([]);
      await wait(1);
      expect(r.sent).toHaveLength(1);
    });
  });

  describe('a restart', () => {
    it('keeps last + interval instead of starting a new interval', async () => {
      const r = await rig({ last: String(T0 - 5 * H) });
      await r.start('startup');
      await wait(1 * H - 1);
      expect(r.sent).toEqual([]);
      await wait(1);
      expect(r.sent).toEqual([1 * H]);
    });

    it('more often than the interval still announces, also for a source that never has', async () => {
      let r = await rig();
      const all: Rig[] = [r];
      await r.start('startup');
      for (let i = 0; i < 4; i++) { // 20 h, a restart every 5 h
        await wait(5 * H);
        r.stop();
        r = r.restart();
        all.push(r);
        await r.start('startup');
      }
      const sent = all.flatMap((x) => x.sent);
      expect(sent).toHaveLength(3);
      expect(sent[0]).toBe(6 * H);
    });

    it('sends nothing early when the feature was just turned on', async () => {
      const r = await rig({ enabled: 'false' });
      await r.start('startup');
      await r.set('enabled', 'true');
      await r.start('settingsSaved'); // due 6 h from here
      await wait(H);
      r.stop();
      const again = r.restart();
      await again.start('startup');
      await wait(5 * H - 1);
      expect(again.sent).toEqual([]);
      await wait(1);
      expect(again.sent).toHaveLength(1);
    });
  });

  describe('one per interval', () => {
    it('Announce on Start and an overdue interval send one announcement, not two', async () => {
      const r = await rig({ onStart: 'true', last: String(T0 - 10 * H) });
      await r.start('startup');
      await wait(5 * MIN);
      expect(r.sent).toEqual([onStartDelay]);
      await wait(6 * H - 5 * MIN);
      expect(r.sent).toHaveLength(1);
      await wait(MIN);
      expect(r.sent).toHaveLength(2);
    });

    it('an announcement sent since the connect moves the planned one to a full interval after it', async () => {
      const r = await rig({ last: String(T0 - 5 * H) }); // due at 1 h
      await r.start('startup');
      await wait(30 * MIN);
      await r.set('last', String(Date.now())); // "Send now"
      await wait(6 * H - 1);
      expect(r.sent).toEqual([]);
      await wait(1);
      expect(r.sent).toEqual([6 * H + 30 * MIN]);
    });

    it('a last announcement stamped in the future does not hold announcements back', async () => {
      const r = await rig({ last: String(T0 + 100 * H) });
      await r.start('startup');
      await wait(6 * H + MIN);
      expect(r.sent).toHaveLength(1);
    });
  });

  describe('a save', () => {
    it('that turns it off stops it, also across a reconnect', async () => {
      const r = await rig({ onStart: 'true', last: String(T0 - 10 * H) });
      await r.start('startup');
      await r.set('enabled', 'false');
      await r.start('settingsSaved');
      r.stop();
      await r.start('startup');
      await wait(24 * H);
      expect(r.sent).toEqual([]);
    });

    it('that turns it off and on again waits a full interval', async () => {
      const r = await rig({ last: String(T0 - 5 * H) }); // due at 1 h
      await r.start('startup');
      await r.set('enabled', 'false');
      await r.start('settingsSaved');
      await r.set('enabled', 'true');
      await r.start('settingsSaved');
      await wait(6 * H - 1);
      expect(r.sent).toEqual([]);
      await wait(1);
      expect(r.sent).toHaveLength(1);
    });

    it('every few seconds does not hold the overdue announcement back', async () => {
      const r = await rig({ last: String(T0 - 10 * H) });
      await r.start('startup');
      for (let i = 0; i < 10; i++) {
        await wait(5 * S);
        await r.start('settingsSaved');
      }
      expect(r.sent).toEqual([30 * S]);
    });
  });

  describe('Announce on Start', () => {
    it('sends at most one per hour however often the link drops', async () => {
      const r = await rig({ onStart: 'true', hours: '24' });
      await r.start('startup');
      for (let i = 0; i < 59; i++) {
        await wait(MIN);
        r.stop();
        await r.start('startup');
      }
      await wait(30 * S);
      expect(r.sent).toEqual([onStartDelay]);
    });

    it('sends nothing after a restart inside the hour', async () => {
      const r = await rig({ onStart: 'true', last: String(T0 - 30 * MIN) });
      await r.start('startup');
      await wait(5 * MIN);
      expect(r.sent).toEqual([]);
    });

    it('two quick connects send one', async () => {
      const r = await rig({ onStart: 'true' });
      await r.start('startup');
      await wait(S);
      r.stop();
      await r.start('startup');
      await wait(MIN);
      expect(r.sent).toEqual([S + onStartDelay]);
    });

    it('a disconnect clears the pending one', async () => {
      const r = await rig({ onStart: 'true' });
      await r.start('startup');
      await wait(S);
      r.stop();
      await wait(MIN);
      expect(r.sent).toEqual([]);
    });

    it('turned off before the timer fires, it sends nothing', async () => {
      const r = await rig({ onStart: 'true' });
      await r.start('startup');
      await r.set('onStart', 'false');
      await wait(MIN);
      expect(r.sent).toEqual([]);
    });
  });
});
