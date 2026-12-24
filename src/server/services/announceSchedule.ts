/**
 * When a source's automatic announcements go out (#6365). One implementation
 * for Meshtastic (`AutoAnnounceService`) and MeshCore (`MeshCoreManager`),
 * which supply their settings keys and the send itself.
 *
 * - Interval mode: the next announcement is the persisted last one + interval,
 *   on a reconnect and after a restart too, so a link that drops more often
 *   than the interval still announces. One that came due while the source was
 *   away goes {@link CONNECT_CATCH_UP_DELAY_MS} after the connect. At most one
 *   per interval per source.
 * - Announce on Start: after a connect, at most one per hour per source, from
 *   the same persisted time.
 * - A settings save never sends anything and never brings the next one forward.
 * - Cron mode fires on its own ticks.
 *
 * Starts overlap (a connect and a save, two quick saves): each reads settings
 * first and arms only if no newer start or stop came meanwhile.
 */
import databaseService from '../../services/database.js';
import { CronOrIntervalScheduler, type ScheduleMode } from './cronOrIntervalScheduler.js';
import { MESHCORE_AUTO_ANNOUNCE_HOURS } from '../utils/schedulerInterval.js';
import { logger } from '../../utils/logger.js';

/**
 * Why the schedule is being (re)armed (#6365). `startup` is the source
 * connecting (process start or a reconnect); `settingsSaved` is a save of the
 * announce settings. Only `startup` may send an Announce on Start
 * announcement, so a save never puts anything on the mesh by itself.
 */
export type AnnounceStartReason = 'startup' | 'settingsSaved';

/** What sent an automatic announcement. */
export type AnnounceTrigger = 'cron' | 'interval' | 'on_start';

/** An interval announcement goes no sooner than this after a connect. */
export const CONNECT_CATCH_UP_DELAY_MS = 30_000;
/** Announce on Start never sends within this long of the persisted last announcement. */
export const START_ANNOUNCE_GUARD_MS = 60 * 60 * 1000;
/**
 * The planned time of the next interval announcement, per source. Lets a
 * restart keep the wait of a source that has no last announcement yet, or was
 * just turned on.
 */
export const ANNOUNCE_NEXT_AT_KEY = 'autoAnnounceNextAt';

/** The longest interval either protocol allows. A plan further off than this is wrong. */
const MAX_INTERVAL_MS = MESHCORE_AUTO_ANNOUNCE_HOURS.max * 60 * 60 * 1000;

/**
 * Delay to the first interval announcement after a save. A save must never
 * make the next announcement earlier than it would have been without it:
 * - nothing planned (the feature was off, or a cron schedule was), or a plan
 *   no interval can explain (the clock moved, a bad stored value; far enough
 *   off, it would overflow the timer and send at once): one full interval from
 *   the save;
 * - otherwise the later of the planned time and the persisted last
 *   announcement + the (new) interval. The last-announcement term is capped at
 *   one interval from now, so a timestamp in the future cannot push the
 *   schedule out further than a fresh start would.
 *
 * A planned time that has already passed (a save just after a connect, before
 * the connect has armed) waits as after a connect: the save itself sends nothing.
 */
export function announceFirstTickAfterSaveMs(
  plannedAt: number | null,
  lastAnnouncementAt: number | null,
  intervalMs: number,
  now: number,
): number {
  if (plannedAt === null || plannedAt - now > MAX_INTERVAL_MS) return intervalMs;
  let nextAt = plannedAt;
  if (lastAnnouncementAt !== null) {
    nextAt = Math.max(nextAt, Math.min(lastAnnouncementAt + intervalMs, now + intervalMs));
  }
  return nextAt > now ? nextAt - now : CONNECT_CATCH_UP_DELAY_MS;
}

/**
 * Delay to the first interval announcement after a connect: the later of the
 * planned time and the last announcement + interval, but not before
 * {@link CONNECT_CATCH_UP_DELAY_MS} and never more than one interval away. A
 * last announcement stamped in the future (the clock moved) is ignored.
 */
export function announceFirstTickAfterConnectMs(
  plannedAt: number | null,
  lastAnnouncementAt: number | null,
  intervalMs: number,
  now: number,
): number {
  const known = [plannedAt];
  if (lastAnnouncementAt !== null && lastAnnouncementAt <= now) known.push(lastAnnouncementAt + intervalMs);
  const times = known.filter((t): t is number => t !== null);
  if (times.length === 0) return intervalMs;
  return Math.min(intervalMs, Math.max(CONNECT_CATCH_UP_DELAY_MS, Math.max(...times) - now));
}

export interface AnnounceScheduleOptions {
  /** The protocol, for log lines. */
  label: string;
  sourceId(): string;
  keys: { enabled: string; onStart: string; lastAt: string };
  /** Announce on Start waits this long after the connect. */
  onStartDelayMs: number;
  /** Reads and clamps the source's cron or interval settings. */
  readMode(): Promise<ScheduleMode>;
  /** False: this tick sends nothing (not connected, or it cannot transmit). */
  canSend(): boolean;
  /** Sends one announcement and persists its time under `keys.lastAt`. */
  send(trigger: AnnounceTrigger): Promise<unknown>;
}

const toTime = (raw: string | null | undefined): number | null => {
  const value = Number(raw);
  return raw && Number.isFinite(value) && value > 0 ? value : null;
};

export class AnnounceSchedule {
  private scheduler: CronOrIntervalScheduler | null = null;
  /** The pending Announce on Start timer: at most one per source. */
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by every start and stop; a start that finds it changed drops out. */
  private generation = 0;
  /** A connect's start has not finished: a save that overtakes it takes over its duties. */
  private connecting: { onStart: boolean } | null = null;
  /** Next interval announcement, kept across a disconnect. Undefined: not read yet. */
  private plannedAt: number | null | undefined;
  /** An interval announcement came due while the source could not send: the next connect catches up. */
  private missedAt: number | null = null;
  /** Automatic sends run one at a time, so each sees the time the previous one stored. */
  private sendChain: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: AnnounceScheduleOptions) {}

  /** `true` while a cron job or interval timer is armed. */
  get running(): boolean {
    return this.scheduler !== null;
  }

  private get tag(): string {
    return `${this.opts.label}:${this.opts.sourceId()}`;
  }

  private read(key: string): Promise<string | null> {
    return databaseService.settings.getSettingForSource(this.opts.sourceId(), key);
  }

  /** (Re)arm from the source's settings. `onStart: false` skips Announce on Start for this connect. */
  async start(reason: AnnounceStartReason, { onStart = true }: { onStart?: boolean } = {}): Promise<void> {
    const generation = ++this.generation;
    const overtaken = () => generation !== this.generation;
    if (reason === 'startup') this.connecting = { onStart };
    try {
      await this.arrange(this.connecting !== null, this.connecting?.onStart ?? false, overtaken);
    } finally {
      // Overtaken, the newer start finishes what this connect began.
      if (!overtaken()) this.connecting = null;
    }
  }

  private async arrange(connect: boolean, onStart: boolean, overtaken: () => boolean): Promise<void> {
    // What is armed now stays armed until the settings are read, so quick
    // saves neither lose its time nor leave a gap.
    const enabled = (await this.read(this.opts.keys.enabled)) === 'true';
    const mode = enabled ? await this.opts.readMode() : null;
    const lastAt = toTime(await this.read(this.opts.keys.lastAt));
    const storedPlan = toTime(await this.read(ANNOUNCE_NEXT_AT_KEY));
    if (overtaken()) return;

    // Synchronous from here to the armed scheduler.
    const now = Date.now();
    const planned =
      (connect ? this.missedAt : null) ??
      this.scheduler?.nextTickAt ??
      (this.plannedAt === undefined ? storedPlan : this.plannedAt);
    // A save leaves it for the next connect, unless it changed what was missed.
    if (connect || mode?.kind !== 'interval') this.missedAt = null;
    this.stopPeriodic();
    if (!mode) {
      this.clearStartTimer();
      logger.debug(`📢 [${this.tag}] Auto-announce is disabled`);
      await this.setPlan(null, storedPlan);
      return;
    }
    if (mode.kind === 'interval') {
      const place = connect ? announceFirstTickAfterConnectMs : announceFirstTickAfterSaveMs;
      mode.firstTickDelayMs = place(planned, lastAt, mode.intervalMs, now);
    }
    if (!this.arm(mode)) {
      await this.setPlan(null, storedPlan);
      return;
    }
    await this.setPlan(mode.kind === 'interval' ? now + mode.firstTickDelayMs! : null, storedPlan);

    // A save never sends (#6365): Announce on Start belongs to the connect.
    if (overtaken() || !onStart) return;
    const blocked = await this.startBlockedReason();
    if (overtaken()) return;
    if (blocked) logger.debug(`📢 [${this.tag}] Skipping startup announcement - ${blocked}`);
    else this.armStartTimer();
  }

  /**
   * Disarm everything: the source disconnected. The planned time is kept for
   * the next connect.
   */
  stop(): void {
    this.generation++;
    this.connecting = null;
    this.clearStartTimer();
    this.stopPeriodic();
  }

  private stopPeriodic(): void {
    if (!this.scheduler) return;
    this.scheduler.stop();
    this.scheduler = null;
    logger.debug(`📢 [${this.tag}] Stopped announce scheduler`);
  }

  private clearStartTimer(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
  }

  private async setPlan(at: number | null, stored: number | null): Promise<void> {
    this.plannedAt = at;
    if (at === stored) return;
    try {
      await databaseService.settings.setSourceSetting(this.opts.sourceId(), ANNOUNCE_NEXT_AT_KEY, at === null ? '' : String(at));
    } catch (error) {
      // Kept in memory: only a restart would miss it.
      logger.warn(`📢 [${this.tag}] Could not store the next announcement time:`, error);
    }
  }

  private arm(mode: ScheduleMode): boolean {
    // The first interval tick was placed by a connect or a save: check it
    // against the last announcement again when it fires.
    let placed = mode.kind === 'interval';
    const scheduler: CronOrIntervalScheduler = new CronOrIntervalScheduler({
      label: this.tag,
      mode,
      onTick: (): Promise<void> => {
        const recheck = placed;
        placed = false;
        return this.inTurn(() => this.tick(scheduler, mode, recheck));
      },
    });
    if (!scheduler.start()) {
      if (mode.kind === 'cron') logger.error(`❌ [${this.tag}] Invalid announce cron expression: ${mode.expression}`);
      return false;
    }
    this.scheduler = scheduler;
    logger.debug(
      `📢 [${this.tag}] Announce scheduler started: ` +
      (mode.kind === 'cron'
        ? `cron ${mode.expression}`
        : `every ${mode.intervalMs / 3_600_000} h, next in ${Math.round((mode.firstTickDelayMs ?? mode.intervalMs) / 60_000)} min`),
    );
    return true;
  }

  private async tick(scheduler: CronOrIntervalScheduler, mode: ScheduleMode, recheck: boolean): Promise<void> {
    const now = Date.now();
    const lastAt = recheck ? toTime(await this.read(this.opts.keys.lastAt)) : null;
    if (mode.kind === 'interval' && lastAt !== null && lastAt <= now && lastAt + mode.intervalMs > now) {
      // One went out since this tick was placed (Announce on Start, "Send
      // now"): wait a full interval after it.
      if (scheduler !== this.scheduler) return;
      const waitMs = lastAt + mode.intervalMs - now;
      this.stopPeriodic();
      this.arm({ ...mode, firstTickDelayMs: waitMs });
      await this.setPlan(now + waitMs, null);
      return;
    }
    // A save may have turned it off just as this fired.
    if ((await this.read(this.opts.keys.enabled)) !== 'true') return;
    if (!this.opts.canSend()) {
      logger.debug(`📢 [${this.tag}] Skipping announcement - not connected to node or TX disabled`);
      if (mode.kind === 'interval') this.missedAt = now;
      return;
    }
    if (mode.kind === 'interval' && scheduler === this.scheduler) {
      // Before the send, so one that fails half way is not sent again by the
      // next connect or restart.
      await this.setPlan(now + mode.intervalMs, null);
    }
    this.missedAt = null;
    await this.opts.send(mode.kind);
  }

  private armStartTimer(): void {
    this.clearStartTimer();
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      void this.inTurn(async () => {
        if (!this.opts.canSend()) {
          logger.debug(`📢 [${this.tag}] Skipping startup announcement for now - not connected; the next connect re-arms it`);
          return;
        }
        const blocked = await this.startBlockedReason();
        if (blocked) logger.debug(`📢 [${this.tag}] Skipping startup announcement - ${blocked}`);
        else await this.opts.send('on_start');
      });
    }, this.opts.onStartDelayMs);
  }

  /** Why Announce on Start must not send now, or null when it may. */
  private async startBlockedReason(): Promise<string | null> {
    if ((await this.read(this.opts.keys.enabled)) !== 'true') return 'auto-announce is disabled';
    if ((await this.read(this.opts.keys.onStart)) !== 'true') return 'Announce on Start is off';
    const lastAt = toTime(await this.read(this.opts.keys.lastAt));
    // Absolute: a clock that moved back must neither open the guard nor hold it for days.
    const sinceMs = lastAt === null ? Infinity : Math.abs(Date.now() - lastAt);
    return sinceMs < START_ANNOUNCE_GUARD_MS
      ? `the last announcement was ${Math.floor(sinceMs / 60_000)} min ago (at most one per hour)`
      : null;
  }

  private inTurn(run: () => Promise<void>): Promise<void> {
    const turn = this.sendChain.then(run).catch((error: unknown) => {
      logger.error(`❌ [${this.tag}] Error in auto-announce:`, error);
    });
    this.sendChain = turn;
    return turn;
  }
}
