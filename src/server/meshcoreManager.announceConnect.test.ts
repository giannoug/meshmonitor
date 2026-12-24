/**
 * MeshCore announcements through the real connect() and link teardown (#6365):
 * Announce on Start, the interval announcement on a link that drops, and the
 * advert burst that follows an announcement. Nothing is stubbed between the
 * connect and the send.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MeshCoreManager, type MeshCoreConfig } from './meshcoreManager.js';
import databaseService from '../services/database.js';
import { logger } from '../utils/logger.js';

const S = 1000;
const H = 3600 * S;
const cfg = { connectionType: 'tcp', tcpHost: 'x', tcpPort: 1, firmwareType: 'companion', heartbeatIntervalSeconds: 0 } as unknown as MeshCoreConfig;
let n = 0;
const managers: MeshCoreManager[] = [];

async function setup(extra: Record<string, string> = {}) {
  const sourceId = `announce-connect-${++n}`;
  const m = new MeshCoreManager(sourceId);
  managers.push(m);
  const stored: Record<string, string> = {
    meshcoreAutoAnnounceEnabled: 'true', meshcoreAutoAnnounceIntervalHours: '6',
    meshcoreAutoAnnounceMessage: 'hi', meshcoreAutoAnnounceChannelIndexes: '0', ...extra,
  };
  for (const [k, v] of Object.entries(stored)) await databaseService.settings.setSourceSetting(sourceId, k, v);
  const a = m as any;
  a.startNativeBackend = async () => { a.nativeBackend = { disconnect: async () => undefined }; };
  for (const step of [
    'refreshLocalNode', 'seedContactsFromDb', 'refreshContacts', 'refreshKnownScopes', 'startVirtualNodeServer',
    'syncChannelsFromDevice', 'startObserver', 'applyDefaultPathHashSize',
  ]) a[step] = vi.fn().mockResolvedValue(undefined);
  a.distanceDeleteScheduler = { start: vi.fn().mockResolvedValue(undefined), stop: vi.fn() };
  const text = vi.spyOn(a, 'sendAutomatedText').mockResolvedValue({ perTarget: [{ sentParts: 1 }], totalParts: 1 });
  const advert = vi.spyOn(a, 'sendAutomatedAdvert').mockResolvedValue({ sent: true });
  const drop = async (): Promise<void> => { await a.teardownTransportOnly(); };
  const save = async (settings: Record<string, string>) => {
    for (const [k, v] of Object.entries(settings)) await databaseService.settings.setSourceSetting(sourceId, k, v);
    await m.startAutoAnnounce('settingsSaved');
  };
  return { m, text, advert, drop, save };
}

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r)); };
/** In steps, so a send stores its time close to when it was due. */
const wait = async (ms: number) => {
  for (let left = ms; left > 0; left -= H / 2) { await vi.advanceTimersByTimeAsync(Math.min(left, H / 2)); await flush(); }
};
const connect = async (m: MeshCoreManager) => {
  const done = m.connect(cfg);
  await flush();
  await wait(50);
  expect(await done).toBe(true);
  await flush();
};

describe('MeshCore announcements across connects', () => {
  beforeEach(() => {
    for (const k of ['debug', 'info', 'warn', 'error'] as const) vi.spyOn(logger, k).mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(Date.UTC(2026, 0, 1));
  });
  afterEach(async () => {
    for (const m of managers.splice(0)) await m.disconnect();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a link that drops every minute sends one Announce on Start announcement an hour', async () => {
    const { m, text, drop } = await setup({ meshcoreAutoAnnounceOnStart: 'true' });
    await connect(m);
    for (let i = 0; i < 59; i++) {
      await wait(60 * S - 100);
      await drop();
      await connect(m);
    }
    await wait(3 * S);
    expect(text).toHaveBeenCalledTimes(1);
  });

  it('two connects within the 2.5 s wait send one', async () => {
    const { m, text, drop } = await setup({ meshcoreAutoAnnounceOnStart: 'true' });
    await connect(m);
    await drop();
    await connect(m);
    await wait(5 * S);
    expect(text).toHaveBeenCalledTimes(1);
  });

  it('a save that overtakes a recovered link does not send the announcement the recovery skipped', async () => {
    const { m, text } = await setup({ meshcoreAutoAnnounceOnStart: 'true' });
    (m as unknown as { connected: boolean }).connected = true;
    await Promise.all([m.startAutoAnnounce('startup', { onStart: false }), m.startAutoAnnounce('settingsSaved')]);
    await wait(60 * S);
    expect(text).not.toHaveBeenCalled();
  });

  it('a link that drops every 5 h still announces every 6 h', async () => {
    const { m, text, drop } = await setup();
    await connect(m);
    for (let i = 0; i < 6; i++) {
      await wait(5 * H);
      await drop();
      await connect(m);
    }
    expect(text.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(text.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it('an announcement due in receive-only mode goes 30 s after the next connect with TX back on', async () => {
    const { m, text, drop } = await setup();
    let tx = true;
    vi.spyOn(m, 'canTransmit').mockImplementation(() => tx);
    await connect(m);
    tx = false;
    await wait(6 * H + S);
    tx = true;
    await drop();
    await connect(m);
    await wait(29 * S);
    expect(text).not.toHaveBeenCalled();
    await wait(2 * S);
    expect(text).toHaveBeenCalledTimes(1);
  });

  describe('the advert burst after an announcement', () => {
    const announced = async () => {
      const rig = await setup({ meshcoreAutoAnnounceAdvertEnabled: 'true', meshcoreAutoAnnounceAdvertDelaySeconds: '30' });
      await connect(rig.m);
      await rig.m.runAutoAnnounceCycle('interval');
      await wait(10 * S);
      return rig;
    };

    it('is still sent, once and on time, after a save', async () => {
      const { m, advert } = await announced();
      await m.startAutoAnnounce('settingsSaved');
      await wait(19 * S);
      expect(advert).not.toHaveBeenCalled();
      await wait(1 * S);
      expect(advert).toHaveBeenCalledTimes(1);
      await wait(60 * S);
      expect(advert).toHaveBeenCalledTimes(1);
    });

    it.each(['meshcoreAutoAnnounceEnabled', 'meshcoreAutoAnnounceAdvertEnabled'])('is not sent after a save that turns %s off', async (key) => {
      const { advert, save } = await announced();
      await save({ [key]: 'false' });
      await wait(60 * S);
      expect(advert).not.toHaveBeenCalled();
    });

    it('is not sent when Auto Announce is turned off while the announcement is going out', async () => {
      const { m, text, advert, save } = await setup({ meshcoreAutoAnnounceAdvertEnabled: 'true', meshcoreAutoAnnounceAdvertDelaySeconds: '30' });
      await connect(m);
      text.mockImplementationOnce(async () => {
        await save({ meshcoreAutoAnnounceEnabled: 'false' });
        return { perTarget: [{ sentParts: 1 }], totalParts: 1 };
      });
      await m.runAutoAnnounceCycle('interval');
      await wait(60 * S);
      expect(advert).not.toHaveBeenCalled();
    });

    it('follows "Send now" with Auto Announce off', async () => {
      const { m, advert } = await setup({ meshcoreAutoAnnounceEnabled: 'false', meshcoreAutoAnnounceAdvertEnabled: 'true', meshcoreAutoAnnounceAdvertDelaySeconds: '30' });
      await connect(m);
      await m.runAutoAnnounceCycle('manual');
      await wait(31 * S);
      expect(advert).toHaveBeenCalledTimes(1);
    });

    it('is still sent after the link dropped and came back', async () => {
      const { m, advert, drop } = await announced();
      await drop();
      await connect(m);
      await wait(20 * S);
      expect(advert).toHaveBeenCalledTimes(1);
    });

    it('is not sent after a disconnect', async () => {
      const { m, advert } = await announced();
      await m.disconnect();
      await connect(m);
      await wait(60 * S);
      expect(advert).not.toHaveBeenCalled();
    });
  });
});
