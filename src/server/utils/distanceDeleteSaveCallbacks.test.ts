/**
 * The settings-save wiring for auto-delete-by-distance (#6365): server.ts
 * routes the settings route's restart/stop callbacks to the source's own
 * manager through these functions. A save while the feature stays on must
 * re-arm with 'settingsSaved' (never a run by itself); a save that turned it
 * on must re-arm with 'enabled' (one run 2 minutes later).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

vi.mock('../../utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
}));

import {
  restartDistanceDeleteAfterSave,
  stopDistanceDeleteAfterSave,
} from './distanceDeleteSaveCallbacks.js';

function makeRegistry() {
  const mgr = {
    startDistanceDeleteScheduler: vi.fn(async () => {}),
    stopDistanceDeleteScheduler: vi.fn(),
  };
  const getManager = vi.fn((id: string) => (id === 'src-1' ? mgr : undefined));
  return { mgr, registry: { getManager } };
}

describe('distance delete save callbacks', () => {
  let r: ReturnType<typeof makeRegistry>;
  beforeEach(() => { r = makeRegistry(); });

  it("a save while it stays on re-arms the source's scheduler with 'settingsSaved'", () => {
    restartDistanceDeleteAfterSave(r.registry, 'src-1');
    expect(r.mgr.startDistanceDeleteScheduler).toHaveBeenCalledTimes(1);
    expect(r.mgr.startDistanceDeleteScheduler).toHaveBeenCalledWith('settingsSaved');

    r.mgr.startDistanceDeleteScheduler.mockClear();
    restartDistanceDeleteAfterSave(r.registry, 'src-1', { justEnabled: false });
    expect(r.mgr.startDistanceDeleteScheduler).toHaveBeenCalledWith('settingsSaved');
  });

  it("a save that turned it on re-arms with 'enabled'", () => {
    restartDistanceDeleteAfterSave(r.registry, 'src-1', { justEnabled: true });
    expect(r.mgr.startDistanceDeleteScheduler).toHaveBeenCalledWith('enabled');
  });

  it("never passes 'startup' (a save is not a process start)", () => {
    restartDistanceDeleteAfterSave(r.registry, 'src-1');
    restartDistanceDeleteAfterSave(r.registry, 'src-1', { justEnabled: true });
    for (const call of r.mgr.startDistanceDeleteScheduler.mock.calls as unknown[][]) {
      expect(call[0]).not.toBe('startup');
    }
  });

  it('is a no-op for a null sourceId or an unknown source', () => {
    restartDistanceDeleteAfterSave(r.registry, null);
    restartDistanceDeleteAfterSave(r.registry, 'nope', { justEnabled: true });
    stopDistanceDeleteAfterSave(r.registry, undefined);
    stopDistanceDeleteAfterSave(r.registry, 'nope');
    expect(r.mgr.startDistanceDeleteScheduler).not.toHaveBeenCalled();
    expect(r.mgr.stopDistanceDeleteScheduler).not.toHaveBeenCalled();
  });

  it("stop routes to the source's own manager", () => {
    stopDistanceDeleteAfterSave(r.registry, 'src-1');
    expect(r.mgr.stopDistanceDeleteScheduler).toHaveBeenCalledTimes(1);
  });

  it('logs, not throws, when the restart fails', async () => {
    r.mgr.startDistanceDeleteScheduler.mockRejectedValueOnce(new Error('boom'));
    expect(() => restartDistanceDeleteAfterSave(r.registry, 'src-1')).not.toThrow();
    await Promise.resolve();
  });
});

// server.ts is too heavy to import in a unit test; read its source instead
// (the same approach as server.settings-persistence.test.ts).
describe('server.ts wiring', () => {
  const serverSource = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../server.ts'),
    'utf8',
  );

  it('routes the settings callbacks through these functions with the save options', () => {
    expect(serverSource).toMatch(
      /restartAutoDeleteByDistanceService:\s*\(sourceId\?: string \| null, opts\?: \{ justEnabled\?: boolean \}\)\s*=>\s*restartDistanceDeleteAfterSave\(sourceManagerRegistry, sourceId, opts\)/,
    );
    expect(serverSource).toMatch(
      /stopAutoDeleteByDistanceService:\s*\(sourceId\?: string \| null\)\s*=>\s*stopDistanceDeleteAfterSave\(sourceManagerRegistry, sourceId\)/,
    );
  });

  it('does not start the distance delete scheduler directly from server.ts', () => {
    const codeLines = serverSource.split('\n').filter((line) => !line.trim().startsWith('//'));
    expect(codeLines.filter((line) => line.includes('startDistanceDeleteScheduler('))).toEqual([]);
  });
});
