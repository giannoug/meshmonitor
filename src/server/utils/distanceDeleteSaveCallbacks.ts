/**
 * Settings-save wiring for auto-delete-by-distance (#3901, #6365).
 *
 * The settings route calls these (through server.ts's callbacks) after a
 * per-source save. Each routes to that source's own manager: there is no
 * global scheduler, so a null sourceId or an unregistered source is a no-op.
 * A save is never a process start: it re-arms with `settingsSaved` (placed
 * from the persisted last run, never a run by itself), or with `enabled` when
 * the save turned the feature on (one run 2 minutes later).
 */
import { logger } from '../../utils/logger.js';
import type { DistanceDeleteStartReason } from '../services/distanceDeleteScheduler.js';

interface DistanceDeleteManager {
  startDistanceDeleteScheduler(reason?: DistanceDeleteStartReason): Promise<void>;
  stopDistanceDeleteScheduler(): void;
}

interface ManagerLookup {
  getManager(sourceId: string): DistanceDeleteManager | undefined;
}

export function restartDistanceDeleteAfterSave(
  registry: ManagerLookup,
  sourceId: string | null | undefined,
  opts: { justEnabled?: boolean } = {},
): void {
  if (!sourceId) return;
  const mgr = registry.getManager(sourceId);
  const reason: DistanceDeleteStartReason = opts.justEnabled ? 'enabled' : 'settingsSaved';
  mgr?.startDistanceDeleteScheduler(reason).catch((err: unknown) =>
    logger.error(`Failed to restart auto-delete-by-distance scheduler for source ${sourceId}:`, err));
}

export function stopDistanceDeleteAfterSave(
  registry: ManagerLookup,
  sourceId: string | null | undefined,
): void {
  if (!sourceId) return;
  registry.getManager(sourceId)?.stopDistanceDeleteScheduler();
}
