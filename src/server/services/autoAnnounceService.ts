/**
 * Auto-announce scheduler + send (#3962 Phase 4.2a PR3 §4b).
 *
 * Extracted from MeshtasticManager: the settings of the periodic "I'm online"
 * announcements (`startAnnounceScheduler` / `setAnnounceInterval` /
 * `restartAnnounceScheduler`; the timing is `AnnounceSchedule`), the actual send
 * (`sendAutoAnnouncement`), and the preview wrapper
 * (`previewAnnouncementMessage`).
 *
 * `replaceAnnouncementTokens` deliberately stays on `MeshtasticManager` —
 * spec §4b hazard: it is shared with `replaceAcknowledgementTokens`,
 * `replaceWelcomeTokens`, `replaceGeofenceTokens`, and the auto-responder's
 * `executeTimerTextMessage` token path. Moving it into an announce-only
 * module would break those other three callers. This service reaches back
 * into the manager for token expansion via the injected `mgr` reference
 * (`mgr.replaceAnnouncementTokens`) instead — the method's visibility was
 * widened from `private` to (default) `public` on the manager solely to
 * make that cross-class call legal; its body and location are unmoved.
 *
 * Import-cycle discipline (task42a_spec.md §3): constructor-injected
 * `import type` reference to MeshtasticManager, never a static value import.
 * A few pieces of manager state needed here (`isConnected`,
 * `rebootMergeInProgress`) are `private` on MeshtasticManager; narrow public
 * accessors bridge them (`isDeviceConnected()` already existed from PR2;
 * `isRebootMergeInProgress()` was added alongside this service) rather than
 * widening the fields themselves — same pattern as
 * `nodeDbMaintenanceService.ts`.
 */
import { parseHopLimitOverride } from '../../utils/hopLimitOverride.js';
import type { MeshtasticManager } from '../meshtasticManager.js';
import databaseService from '../../services/database.js';
import { AnnounceSchedule, type AnnounceStartReason } from './announceSchedule.js';
import type { ScheduleMode } from './cronOrIntervalScheduler.js';
import { logger } from '../../utils/logger.js';
import {
  AUTO_ANNOUNCE_HOURS,
  clampIntervalSetting,
  NODEINFO_BROADCAST_DELAY_SECONDS,
} from '../utils/schedulerInterval.js';

/** Skip-if-still-queued key for this source's announcements (#6330). */
const ANNOUNCE_BACKLOG_KEY = 'announce';

/** Announce on Start waits this long after connect (reboot detection, ghost cleanup). */
const START_ANNOUNCE_DELAY_MS = 30_000;

export class AutoAnnounceService {
  private readonly schedule: AnnounceSchedule;

  constructor(private readonly mgr: MeshtasticManager) {
    this.schedule = new AnnounceSchedule({
      label: 'Meshtastic',
      sourceId: () => this.mgr.sourceId,
      keys: { enabled: 'autoAnnounceEnabled', onStart: 'autoAnnounceOnStart', lastAt: 'lastAnnouncementTime' },
      onStartDelayMs: START_ANNOUNCE_DELAY_MS,
      readMode: () => this.readMode(),
      // TX-disabled radios cannot broadcast announcements; skip quietly and let
      // the schedule keep running so a later TX re-enable resumes automatically (#4294).
      // UDP Broadcast counts as a transmit path — a LAN peer relays for us (#4394).
      canSend: () => this.mgr.isDeviceConnected() && this.mgr.canTransmit(),
      send: () => this.sendAutoAnnouncement(true),
    });
  }

  /** `true` while a cron job or interval timer is armed. */
  get running(): boolean {
    return this.schedule.running;
  }

  /**
   * (Re)arm the schedule from this source's settings. On `startup` (each
   * connect) the next interval announcement is the last one + interval, and
   * Announce on Start may send 30 s later. On `settingsSaved` nothing is sent.
   * The timing rules are in {@link AnnounceSchedule} (#6365).
   */
  startAnnounceScheduler(reason: AnnounceStartReason = 'startup'): Promise<void> {
    return this.schedule.start(reason);
  }

  /** Cron vs interval — per-source, written by AutoAnnounceSection via /api/settings?sourceId=. */
  private async readMode(): Promise<ScheduleMode> {
    const sourceId = this.mgr.sourceId;
    if ((await databaseService.settings.getSettingForSource(sourceId, 'autoAnnounceUseSchedule')) === 'true') {
      return {
        kind: 'cron',
        expression: (await databaseService.settings.getSettingForSource(sourceId, 'autoAnnounceSchedule')) || '0 */6 * * *',
      };
    }
    // Clamp to the UI's 3–24 h: nothing upstream bounds the stored value, and
    // above ~596 h the delay overflows so setInterval announces every 1 ms.
    const intervalHours = clampIntervalSetting(
      parseInt((await databaseService.settings.getSettingForSource(sourceId, 'autoAnnounceIntervalHours')) || '6'),
      AUTO_ANNOUNCE_HOURS,
      `Source ${sourceId} autoAnnounceIntervalHours`,
      6,
    );
    return { kind: 'interval', intervalMs: intervalHours * 60 * 60 * 1000 };
  }

  setAnnounceInterval(hours: number): void {
    if (hours < 3 || hours > 24) {
      throw new Error('Announce interval must be between 3 and 24 hours');
    }

    logger.debug(`📢 Announce interval updated to ${hours} hours`);

    if (this.mgr.isDeviceConnected()) {
      this.startAnnounceScheduler('settingsSaved').catch(err => logger.error('Error starting announce scheduler:', err));
    }
  }

  restartAnnounceScheduler(): void {
    logger.debug('📢 Restarting announce scheduler due to settings change');

    if (this.mgr.isDeviceConnected()) {
      this.startAnnounceScheduler('settingsSaved').catch(err => logger.error('Error restarting announce scheduler:', err));
    }
  }

  /**
   * Disarm the schedule and any pending Announce on Start timer. Idempotent —
   * safe to call from both `disconnect()` and `userDisconnect()`.
   * `startAnnounceScheduler()` re-arms on the next (re)connect via
   * `handleConnected`.
   */
  stop(): void {
    this.schedule.stop();
  }

  async sendAutoAnnouncement(triggeredByAutomation = false): Promise<void> {
    if (this.mgr.isRebootMergeInProgress()) {
      logger.debug('📢 Skipping auto-announcement - reboot merge in progress');
      return;
    }

    // Airtime cutoff: skip scheduled announcements while the mesh is congested.
    // Manual "Send Announcement" requests (triggeredByAutomation = false) are
    // always allowed through.
    if (triggeredByAutomation && await this.mgr.isAutomationAirtimeGated()) {
      return;
    }

    // Skip if still queued (#6330): the previous announcement has not left
    // this source's message queue yet. Scheduled fires only; the manual
    // "Send Announcement" button always goes through.
    if (triggeredByAutomation && this.mgr.isAutomationBacklogged(ANNOUNCE_BACKLOG_KEY)) {
      logger.info(`📢 Auto-announce (${ANNOUNCE_BACKLOG_KEY}, source ${this.mgr.sourceId}): skipped, the previous announcement is still in the message queue`);
      return;
    }

    try {
      // All auto-announce settings are per-source (written by AutoAnnounceSection
      // via /api/settings?sourceId=).
      const settings = databaseService.settings;
      const sourceId = this.mgr.sourceId;

      const message = await settings.getSettingForSource(sourceId, 'autoAnnounceMessage') || 'MeshMonitor {VERSION} online for {DURATION} {FEATURES}';

      // Multi-channel support: read JSON array, fall back to legacy single index
      let channelIndexes: number[];
      const channelIndexesStr = await settings.getSettingForSource(sourceId, 'autoAnnounceChannelIndexes');
      if (channelIndexesStr) {
        try {
          const parsed = JSON.parse(channelIndexesStr);
          channelIndexes = Array.isArray(parsed) ? parsed.filter(n => typeof n === 'number') : [0];
        } catch {
          channelIndexes = [0];
        }
      } else {
        // Legacy migration: read old single channel setting (pre-4.0, global-only)
        const legacyIndex = parseInt(await settings.getSetting('autoAnnounceChannelIndex') || '0');
        channelIndexes = [legacyIndex];
      }

      if (channelIndexes.length === 0) {
        channelIndexes = [0];
      }

      // Hop-limit override (#5121). Unset/'inherit' keeps the node's own hop
      // limit; 0 keeps a status announcement to the local RF neighbourhood.
      const hopLimitOverride = parseHopLimitOverride(
        await settings.getSettingForSource(sourceId, 'autoAnnounceHopLimit'),
      );

      // Replace tokens
      const replacedMessage = await this.mgr.replaceAnnouncementTokens(message);

      logger.debug(`📢 Sending auto-announcement to ${channelIndexes.length} channel(s) [${channelIndexes.join(',')}]: "${replacedMessage}"`);

      // A scheduled/automation-triggered announcement is automation traffic
      // (#5414); the manual "Send Announcement" button is not.
      const origin = triggeredByAutomation ? 'automation' : 'manual';

      // Split long messages (#6330, opt-in, off by default): up to 3 marked
      // parts, part i to every channel, then part i+1. Off: cut to the
      // 200-byte cap. Queue items keep the single-attempt broadcast rule.
      const split = (await settings.getSettingForSource(sourceId, 'autoAnnounceSplitLongMessages')) === 'true';
      // Not awaited: a split sequence waits between parts, and the last-fire
      // time below must be stamped now.
      void this.mgr.runAutomationFire(ANNOUNCE_BACKLOG_KEY, () => this.mgr.sendAutomatedText(replacedMessage, {
        channels: channelIndexes,
        split,
        label: 'Auto-announcement',
        maxAttempts: 1, // single attempt, no retry for broadcasts
        hopLimitOverride,
        origin,
        backlogKey: ANNOUNCE_BACKLOG_KEY,
      })).catch((error: Error) => {
        logger.warn(`❌ Auto-announcement send failed: ${error.message}`);
      });

      // Update last announcement time (per-source)
      if (sourceId) {
        await databaseService.settings.setSourceSetting(sourceId, 'lastAnnouncementTime', Date.now().toString());
      } else {
        await databaseService.settings.setSetting('lastAnnouncementTime', Date.now().toString());
      }
      logger.debug('📢 Last announcement time updated');

      // Check if NodeInfo broadcasting is enabled (per-source)
      const nodeInfoEnabled = await settings.getSettingForSource(sourceId, 'autoAnnounceNodeInfoEnabled') === 'true';
      if (nodeInfoEnabled) {
        try {
          const nodeInfoChannelsStr = await settings.getSettingForSource(sourceId, 'autoAnnounceNodeInfoChannels') || '[]';
          const nodeInfoChannels = JSON.parse(nodeInfoChannelsStr) as number[];
          // Clamp to the UI's 10–300 s. A 0/NaN/overflowed delay sent the
          // per-channel NodeInfo broadcasts back to back.
          const nodeInfoDelaySeconds = clampIntervalSetting(
            parseInt(await settings.getSettingForSource(sourceId, 'autoAnnounceNodeInfoDelaySeconds') || '30'),
            NODEINFO_BROADCAST_DELAY_SECONDS,
            `Source ${sourceId} autoAnnounceNodeInfoDelaySeconds`,
            30,
          );

          if (nodeInfoChannels.length > 0) {
            logger.debug(`📢 NodeInfo broadcasting enabled - will broadcast to ${nodeInfoChannels.length} channel(s)`);
            // Run NodeInfo broadcasting asynchronously (don't block the announcement)
            this.mgr.broadcastNodeInfoToChannels(nodeInfoChannels, nodeInfoDelaySeconds, { origin }).catch(error => {
              logger.error('❌ Error in NodeInfo broadcasting:', error);
            });
          }
        } catch (parseError) {
          logger.error('❌ Error parsing NodeInfo channels setting:', parseError);
        }
      }
    } catch (error) {
      logger.error('❌ Error sending auto-announcement:', error);
    }
  }

  /**
   * Public wrapper for `mgr.replaceAnnouncementTokens`, used by the preview
   * API endpoint (`GET /api/announce/preview`).
   */
  async previewAnnouncementMessage(message: string): Promise<string> {
    return this.mgr.replaceAnnouncementTokens(message);
  }
}
