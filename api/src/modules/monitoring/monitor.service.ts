import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { RenderedEmail } from '@/infra/external/email/email-templates';
import { EmailService } from '@/modules/email/application/email.service';
import { PlatformReadSession } from '@/modules/platform-admin/infra/platform-read-session';
import { schemaQualifier } from '@/modules/platform-admin/infra/read/schema-qualifier';
import { buildChecks } from './monitor.checks';
import { readMonitorConfig } from './monitor.config';
import {
  renderAlert,
  renderResolved,
  type MonitorMessageInput,
} from './monitor.email';
import { MonitorFindingsRepository } from './monitor-findings.repository';
import {
  MAX_IDS,
  type MonitorCheck,
  type MonitorConfig,
  type MonitorFinding,
  type MonitorTarget,
} from './monitor.types';

export interface MonitorRunResult {
  opened: number;
  repeated: number;
  resolved: number;
  failedChecks: string[];
}

const HOUR_MS = 3_600_000;

function messageOf(
  code: MonitorFinding['code'],
  targetKey: string,
  details: Record<string, unknown>,
  since: Date,
): MonitorMessageInput {
  return {
    code,
    targetKey,
    ids: Array.isArray(details.ids) ? (details.ids as string[]) : [],
    count: typeof details.count === 'number' ? details.count : 0,
    since,
    extra:
      typeof details.extra === 'object' && details.extra !== null
        ? (details.extra as Record<string, number | string>)
        : undefined,
  };
}

/**
 * The business watchdog. Runs the checks, keeps one stored finding per open problem and e-mails
 * people: a new problem right away, a still-open one again after MONITOR_REPEAT_HOURS, and a
 * "resolved" e-mail when it disappears. A check that fails to run never resolves its findings.
 */
@Injectable()
export class MonitorService {
  private readonly logger = new Logger(MonitorService.name);
  private readonly table: (name: string) => string;

  constructor(
    private readonly config: ConfigService,
    private readonly session: PlatformReadSession,
    private readonly findings: MonitorFindingsRepository,
    private readonly email: EmailService,
    @InjectDataSource() dataSource: DataSource,
  ) {
    this.table = schemaQualifier(dataSource);
  }

  async run(now: Date = new Date()): Promise<MonitorRunResult | null> {
    const cfg = readMonitorConfig(this.config);
    if (!cfg.enabled) return null;
    const result: MonitorRunResult = {
      opened: 0,
      repeated: 0,
      resolved: 0,
      failedChecks: [],
    };
    for (const check of this.checksToRun(cfg)) {
      try {
        const targets = await this.session.run((q) => check.run(q, now));
        await this.reconcile(check, targets, cfg, now, result);
      } catch (error: unknown) {
        result.failedChecks.push(check.code);
        this.logger.error(
          { event: 'monitor_check_failed', code: check.code, err: error },
          'A monitor check failed; the others keep running',
        );
      }
    }
    this.logger.log({ event: 'monitor_run', ...result });
    return result;
  }

  private checksToRun(cfg: MonitorConfig): MonitorCheck[] {
    return buildChecks(cfg, this.table).filter(
      (check) =>
        (!check.needsBilling || cfg.billingEnabled) &&
        (!check.needsPix || cfg.pixEnabled),
    );
  }

  private async reconcile(
    check: MonitorCheck,
    targets: MonitorTarget[],
    cfg: MonitorConfig,
    now: Date,
    result: MonitorRunResult,
  ): Promise<void> {
    const open = new Map(
      (await this.findings.listOpen(check.code)).map((f) => [f.targetKey, f]),
    );
    for (const target of targets) {
      const details = {
        ids: target.ids.slice(0, MAX_IDS),
        count: target.count,
        since: target.since.toISOString(),
        ...(target.extra ? { extra: target.extra } : {}),
      };
      const existing = open.get(target.key);
      open.delete(target.key);
      if (!existing) {
        const created = await this.findings.open(
          check.code,
          target.key,
          details,
          now,
        );
        // Null: another worker opened it between our read and our insert; it sends that e-mail.
        if (!created) continue;
        result.opened += 1;
        await this.notify(
          created.id,
          renderAlert(this.input(check, target), cfg),
          cfg,
          now,
        );
        continue;
      }
      await this.findings.touch(existing.id, details, now);
      const due =
        !existing.lastNotifiedAt ||
        now.getTime() - existing.lastNotifiedAt.getTime() >=
          cfg.repeatHours * HOUR_MS;
      if (!due) continue;
      // Without recipients nothing is sent and nothing is marked, so adding one later alerts at once.
      result.repeated += 1;
      await this.notify(
        existing.id,
        renderAlert(this.input(check, target), cfg),
        cfg,
        now,
      );
    }
    // What is left in `open` was not found this time: it is over.
    for (const gone of open.values()) {
      await this.findings.resolve(gone.id, now);
      result.resolved += 1;
      if (!gone.lastNotifiedAt) continue; // nobody was told it was open
      const stored = gone.details.since;
      const since =
        typeof stored === 'string' ? new Date(stored) : gone.firstSeenAt;
      await this.send(
        renderResolved(
          messageOf(gone.code, gone.targetKey, gone.details, since),
          cfg,
          now,
        ),
        cfg,
      );
    }
  }

  private input(
    check: MonitorCheck,
    target: MonitorTarget,
  ): MonitorMessageInput {
    return {
      code: check.code,
      targetKey: target.key,
      ids: target.ids.slice(0, MAX_IDS),
      count: target.count,
      since: target.since,
      extra: target.extra,
    };
  }

  /** Sends the alert and, only if it was queued for someone, marks the finding as notified. */
  private async notify(
    id: string,
    rendered: RenderedEmail,
    cfg: MonitorConfig,
    now: Date,
  ): Promise<void> {
    if (await this.send(rendered, cfg))
      await this.findings.markNotified(id, now);
  }

  private async send(
    rendered: RenderedEmail,
    cfg: MonitorConfig,
  ): Promise<boolean> {
    if (cfg.alertEmails.length === 0) return false;
    let queued = false;
    for (const to of cfg.alertEmails) {
      try {
        await this.email.enqueueNotice(to, rendered);
        queued = true;
      } catch (error: unknown) {
        this.logger.error(
          {
            event: 'monitor_email_failed',
            subject: rendered.subject,
            err: error,
          },
          'Could not queue the monitor e-mail',
        );
      }
    }
    return queued;
  }
}
