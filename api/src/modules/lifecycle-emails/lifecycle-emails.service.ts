import { PRODUCT_NOTES_PER_AVULSO } from '@/modules/credits/domain/avulso';
import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { weeklySummaryEmail } from '@/infra/external/email/weekly-summary-email';
import {
  firstInvoiceEmail,
  monthlySummaryEmail,
  paymentPendingEmail,
  type RenderedEmail,
} from '@/infra/external/email/email-templates';
import {
  runWithoutDatabaseScope,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import type { LockPort } from '@/infra/redis/lock.port';
import { LOCK_PORT } from '@/infra/redis/redis.constants';
import { BillingUsageService } from '@/modules/billing/application/billing-usage.service';
import { TenantRecipientsService } from '@/modules/credits-alerts/tenant-recipients.service';
import type { WeeklySummaryJobRef } from '@/infra/queues/email-job.types';
import { EmailService } from '@/modules/email/application/email.service';
import {
  monthLabel,
  previousMonth,
} from '@/modules/invoice/application/package/package-month';
import {
  LIVE_INVOICE_AUTHORIZED,
  type LiveInvoiceAuthorizedEvent,
} from '@/shared/events/live-invoice-authorized.events';
import { EmailPreferencesService } from '@/modules/auth/application/email-preferences.service';
import type { AuthUser } from '@/modules/auth/domain/auth-user';
import { CreditsPace } from '@/modules/credits-alerts/credits-pace.service';
import { MeiLimitService } from '@/modules/mei-limit/application/mei-limit.service';
import { currentYear } from '@/modules/mei-limit/domain/mei-limit';
import { IMeiLimitRepository } from '@/modules/mei-limit/domain/mei-limit.repository';
import { brtDayStart, brtMonthWindow, brtWeekWindow } from './brt-time';
import { LifecycleEmailSettings } from '@/modules/credits-alerts/lifecycle-email.settings';
import {
  LifecycleEmailLedger,
  type LifecycleEmailKind,
} from './infra/lifecycle-email.ledger';
import { LifecycleStatsRepository } from './infra/lifecycle-stats.repository';
import { WeeklyStatsRepository } from './infra/weekly-stats.repository';
import {
  attentionItems,
  certificateItems,
  changeBetween,
  creditsItem,
  meiItems,
  summarizeIssued,
  shortName,
  TYPE_LABEL,
  CERTIFICATE_WARNING_DAYS,
  type AttentionItem,
  type MeiYearStatus,
  type WeekIssued,
} from './weekly-summary.model';

const DEFAULT_APP_URL = 'https://www.corvo.tech/app';
const HOUR_MS = 3_600_000;
/** A purchase is reminded about from 24 hours after it started, for as long as 3 days. */
const REMINDER_AFTER_MS = 24 * HOUR_MS;
const REMINDER_UNTIL_MS = 72 * HOUR_MS;
const YEAR_MS = 365 * 24 * HOUR_MS;
/** Longer than any rerun of the same week. */
const RECIPIENT_MARKER_MS = 8 * 24 * HOUR_MS;

/** One per workspace, week and reader; the address is hashed so it never shows in a Redis key. */
const recipientMarkerKey = (
  tenantId: string,
  period: string,
  address: string,
): string =>
  `lifecycle:weekly-summary:to:${tenantId}:${period}:${createHash('sha256').update(address).digest('hex')}`;

const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

export type LifecycleOutcome =
  | 'sent'
  | 'off'
  | 'nothing-to-report'
  | 'daily-limit'
  | 'already-sent'
  | 'no-recipients'
  | 'failed';

/**
 * The owner-facing lifecycle e-mails: first live invoice, monthly summary, pending payment and the
 * weekly summary. Rules shared by all: live data only, and never twice for the same period (the
 * ledger's unique key decides, so two workers cannot race). All but the weekly summary also obey
 * "at most one of these e-mails per workspace per day".
 */
@Injectable()
export class LifecycleEmailsService {
  private readonly logger = new Logger(LifecycleEmailsService.name);

  constructor(
    private readonly settings: LifecycleEmailSettings,
    private readonly ledger: LifecycleEmailLedger,
    private readonly stats: LifecycleStatsRepository,
    private readonly recipients: TenantRecipientsService,
    private readonly usage: BillingUsageService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
    @Inject(LOCK_PORT) private readonly locks: LockPort,
    private readonly weekly: WeeklyStatsRepository,
    private readonly preferences: EmailPreferencesService,
    private readonly pace: CreditsPace,
    private readonly mei: MeiLimitService,
    private readonly meiRepository: IMeiLimitRepository,
  ) {}

  private page(path: string): string {
    const base = (this.config.get<string>('APP_URL') ?? DEFAULT_APP_URL)
      .replace(/\/+$/, '')
      .replace(/\/app$/, '');
    return `${base}/app/${path}`;
  }

  /** The web origin: APP_URL without the trailing /app (pages that live outside the app, like /unsubscribe). */
  private origin(): string {
    return (this.config.get<string>('APP_URL') ?? DEFAULT_APP_URL)
      .replace(/\/+$/, '')
      .replace(/\/app$/, '');
  }

  /**
   * Common path: daily limit, build the message, claim the period, queue it. A failure after the
   * claim gives the claim back, so the next run can try again.
   */
  private async deliver(
    tenantId: string,
    kind: LifecycleEmailKind,
    period: string,
    build: () => Promise<RenderedEmail | null>,
    now: Date,
  ): Promise<LifecycleOutcome> {
    try {
      if ((await this.ledger.countSince(tenantId, brtDayStart(now))) > 0)
        return 'daily-limit';
      const message = await build();
      if (!message) return 'nothing-to-report';
      if (!(await this.ledger.claim(tenantId, kind, period)))
        return 'already-sent';
      try {
        const to = await this.recipients.ownerEmailsFor(tenantId);
        if (to.length === 0) {
          await this.ledger.release(tenantId, kind, period);
          this.logger.warn({
            event: 'lifecycle_email_no_recipients',
            tenantId,
            kind,
          });
          return 'no-recipients';
        }
        for (const address of to)
          await this.email.enqueueNotice(address, message);
        this.logger.log({
          event: 'lifecycle_email_sent',
          tenantId,
          kind,
          recipients: to.length,
        });
        return 'sent';
      } catch (error) {
        await this.ledger.release(tenantId, kind, period);
        throw error;
      }
    } catch (error) {
      // Best effort: a lifecycle e-mail never breaks the work that triggered it.
      this.logger.warn({
        event: 'lifecycle_email_failed',
        tenantId,
        kind,
        error: error instanceof Error ? error.message : String(error),
      });
      return 'failed';
    }
  }

  /** The first live invoice of a workspace: one e-mail, ever. */
  @OnEvent(LIVE_INVOICE_AUTHORIZED)
  async onLiveInvoiceAuthorized(
    event: LiveInvoiceAuthorizedEvent,
  ): Promise<LifecycleOutcome> {
    if (!this.settings.isOn('firstInvoice')) return 'off';
    try {
      // The event comes from inside another request or job: start from a clean scope.
      return await runWithoutDatabaseScope(() =>
        runWithTenant(event.tenantId, () => this.firstInvoice(event)),
      );
    } catch (error) {
      this.logger.warn({
        event: 'lifecycle_email_failed',
        tenantId: event.tenantId,
        kind: 'first-invoice',
        error: error instanceof Error ? error.message : String(error),
      });
      return 'failed';
    }
  }

  private async firstInvoice(
    event: LiveInvoiceAuthorizedEvent,
  ): Promise<LifecycleOutcome> {
    // Every authorization comes here: after the first one, this marker stops the database check.
    const marker = await this.locks.acquire(
      `lifecycle:first-invoice:${event.tenantId}`,
      { ttlMs: YEAR_MS },
    );
    if (!marker) return 'already-sent';
    const outcome = await this.firstInvoiceOutcome(event);
    // Give the marker back when it can be tried again; otherwise it stays for good.
    if (outcome === 'failed' || outcome === 'no-recipients')
      await this.locks.release(marker);
    return outcome;
  }

  private async firstInvoiceOutcome(
    event: LiveInvoiceAuthorizedEvent,
  ): Promise<LifecycleOutcome> {
    if (
      await this.stats.hasEarlierLiveAuthorization(
        event.tenantId,
        event.invoiceId,
        event.authorizedAt,
      )
    )
      return 'nothing-to-report';
    return this.deliver(
      event.tenantId,
      'first-invoice',
      'once',
      () =>
        Promise.resolve(
          firstInvoiceEmail({
            customerEmailed: event.customerEmailed,
            integrationsUrl: this.page('integrations'),
          }),
        ),
      new Date(),
    );
  }

  /** The month that ended: what was issued, rejected and what is left. Called for one workspace. */
  async sendMonthlySummary(
    tenantId: string,
    now = new Date(),
  ): Promise<LifecycleOutcome> {
    if (!this.settings.isOn('monthlySummary')) return 'off';
    const month = previousMonth(now);
    return this.deliver(
      tenantId,
      'monthly-summary',
      month,
      async () => {
        const { start, end } = brtMonthWindow(month);
        const summary = await this.stats.monthSummary(tenantId, start, end);
        if (summary.count === 0) return null;
        const status = await this.usage.status(tenantId);
        return monthlySummaryEmail({
          monthLabel: monthLabel(month),
          count: summary.count,
          total: brl.format(summary.totalCents / 100),
          topCustomers: summary.topCustomers,
          rejected: summary.rejected,
          // A shared workspace has no balance of its own to report.
          // Avulsos pay either type: 1 service note or 10 product notes.
          creditsRemaining:
            status.shared || status.unlimited
              ? null
              : {
                  services:
                    (status.services.remaining ?? 0) + status.avulsoBalance,
                  products:
                    (status.products.remaining ?? 0) +
                    status.packRemaining +
                    status.avulsoBalance * PRODUCT_NOTES_PER_AVULSO,
                },
          hasAccountant: summary.mainCompany?.hasAccountant ?? false,
          accountantUrl: this.page(
            summary.mainCompany
              ? `companies/${summary.mainCompany.id}`
              : 'companies',
          ),
        });
      },
      now,
    );
  }

  /** One reminder for a checkout left unpaid for a day. Called for one workspace. */
  async sendPaymentReminder(
    tenantId: string,
    now = new Date(),
  ): Promise<LifecycleOutcome> {
    if (!this.settings.isOn('pendingPayment')) return 'off';
    const pending = await runWithTenant(tenantId, () =>
      this.stats.pendingPurchases(
        tenantId,
        new Date(now.getTime() - REMINDER_UNTIL_MS),
        new Date(now.getTime() - REMINDER_AFTER_MS),
      ),
    );
    // Only the newest purchase is mentioned; the older ones count as reminded with it.
    for (const purchase of pending) {
      const outcome = await this.deliver(
        tenantId,
        'payment-pending',
        purchase.id,
        () =>
          Promise.resolve(
            paymentPendingEmail({
              what:
                purchase.kind === 'avulso' && purchase.units
                  ? `${purchase.units} ${purchase.units === 1 ? 'nota' : 'notas'}`
                  : 'uma assinatura do Corvo',
              billingUrl: this.page('billing'),
            }),
          ),
        now,
      );
      if (outcome === 'already-sent') continue;
      if (outcome === 'sent')
        for (const older of pending)
          if (older.id !== purchase.id)
            await this.ledger.claim(tenantId, 'payment-pending', older.id);
      return outcome;
    }
    return 'nothing-to-report';
  }

  /**
   * The weekly summary of one workspace, for the week that ends at the latest Friday 16:00 (São
   * Paulo). Every workspace gets it, a quiet week in a short version. Each owner who has not
   * turned it off gets their own copy, with their own unsubscribe link.
   *
   * It does NOT obey the "one lifecycle e-mail per workspace per day" rule, and it is not counted
   * by it either (see `LifecycleEmailLedger.countSince`): the owner expects it every Friday, it
   * is scheduled, and it can be turned off with one click. Holding it back because a payment
   * reminder went out that morning would only make it irregular.
   */
  async sendWeeklySummary(
    tenantId: string,
    now = new Date(),
  ): Promise<LifecycleOutcome> {
    if (!this.settings.isOn('weeklySummary')) return 'off';
    const week = brtWeekWindow(now);
    try {
      const readers = (await this.recipients.ownerUsersFor(tenantId)).filter(
        (user) => user.weeklySummaryEnabled !== false,
      );
      if (readers.length === 0) return 'no-recipients';
      // Before the claim: a later run of the same week may still find something to tell.
      if (await this.isQuietAdditionalWorkspace(tenantId, week))
        return 'nothing-to-report';
      if (!(await this.ledger.claim(tenantId, 'weekly-summary', week.key)))
        return 'already-sent';
      try {
        const data = {
          ...(await this.weeklyData(tenantId, week, now)),
          workspace: await this.recipients.workspaceLabelFor(tenantId, readers),
        };
        const queued = await this.queueWeeklyCopies(
          tenantId,
          readers,
          data,
          week,
        );
        if (queued === 0) return 'already-sent';
        this.logger.log({
          event: 'lifecycle_email_sent',
          tenantId,
          kind: 'weekly-summary',
          recipients: queued,
          liveNotes: data.issued.count,
        });
        return 'sent';
      } catch (error) {
        await this.ledger.release(tenantId, 'weekly-summary', week.key);
        throw error;
      }
    } catch (error) {
      this.logger.warn({
        event: 'lifecycle_email_failed',
        tenantId,
        kind: 'weekly-summary',
        error: error instanceof Error ? error.message : String(error),
      });
      return 'failed';
    }
  }

  /**
   * A person's first workspace always gets the summary. An additional one only with a company
   * registered and notes issued or rejected in the week.
   */
  private async isQuietAdditionalWorkspace(
    tenantId: string,
    week: ReturnType<typeof brtWeekWindow>,
  ): Promise<boolean> {
    if (!(await this.recipients.isAdditionalWorkspace(tenantId))) return false;
    if (!(await this.weekly.hasCompany(tenantId))) return true;
    const [issued, rejected] = await Promise.all([
      this.weekly.issuedBetween(tenantId, week.start, week.end),
      this.weekly.rejectedBetween(tenantId, week.start, week.end),
    ]);
    return rejected === 0 && !issued.some((row) => row.count > 0);
  }

  /** How many copies were queued now: a rerun skips whoever already has this week's. */
  private async queueWeeklyCopies(
    tenantId: string,
    readers: AuthUser[],
    data: Parameters<LifecycleEmailsService['weeklyMessage']>[1],
    week: ReturnType<typeof brtWeekWindow>,
  ): Promise<number> {
    let queued = 0;
    for (const reader of readers)
      if (await this.queueWeeklyCopy(tenantId, reader, data, week)) queued += 1;
    return queued;
  }

  /** False when this reader's copy of the week is already queued or delivered. */
  private async queueWeeklyCopy(
    tenantId: string,
    reader: AuthUser,
    data: Parameters<LifecycleEmailsService['weeklyMessage']>[1],
    week: ReturnType<typeof brtWeekWindow>,
  ): Promise<boolean> {
    const to = reader.email.toLowerCase();
    const marker = await this.locks.acquire(
      recipientMarkerKey(tenantId, week.key, to),
      { ttlMs: RECIPIENT_MARKER_MS },
    );
    if (!marker) return false;
    try {
      await this.email.enqueueNotice(
        to,
        this.weeklyMessage(reader, data, week),
        {
          tenantId,
          kind: 'weekly-summary',
          period: week.key,
          markerToken: marker.token,
        },
      );
    } catch (error) {
      await this.locks.release(marker);
      throw error;
    }
    return true;
  }

  /**
   * A queued weekly summary failed for good: frees that reader's marker and the week's record, so
   * the next run sends it again. Readers who keep their marker are not sent a second copy.
   */
  async releaseWeeklySummary(
    ref: WeeklySummaryJobRef,
    to: string,
  ): Promise<void> {
    await runWithoutDatabaseScope(async () => {
      // Marker first: a run that wins the record must already find the reader free.
      await this.locks.release({
        key: recipientMarkerKey(ref.tenantId, ref.period, to),
        token: ref.markerToken,
        ttlMs: RECIPIENT_MARKER_MS,
      });
      await this.ledger.release(ref.tenantId, ref.kind, ref.period);
    });
  }

  private async weeklyData(
    tenantId: string,
    week: ReturnType<typeof brtWeekWindow>,
    now: Date,
  ) {
    const [rows, previousRows, topCustomers, rejected, manualReview, certs] =
      await Promise.all([
        this.weekly.issuedBetween(tenantId, week.start, week.end),
        this.weekly.issuedBetween(tenantId, week.previousStart, week.start),
        this.weekly.topCustomers(tenantId, week.start, week.end, 3),
        this.weekly.rejectedBetween(tenantId, week.start, week.end),
        this.weekly.inManualReview(tenantId),
        this.weekly.expiringCertificates(
          tenantId,
          new Date(now.getTime() + CERTIFICATE_WARNING_DAYS * 86_400_000),
        ),
      ]);
    const names = await this.weekly.companyNames(
      tenantId,
      rows.map((row) => row.companyId),
    );
    const issued = summarizeIssued(rows, names);
    const previous = summarizeIssued(previousRows, names);
    const attention = attentionItems({
      rejected,
      manualReview,
      certificates: certificateItems(certs, now),
      mei: await this.meiAttention(tenantId, now),
      credits: await this.creditsAttention(tenantId, now),
    });
    return {
      issued,
      previous,
      topCustomers,
      attention,
    };
  }

  /**
   * MEI companies near or past the yearly limit. Only the first MEI_COMPANIES_CHECKED are asked
   * (a few queries each), so a huge workspace stays cheap; a failure only leaves the lines out.
   */
  private async meiAttention(
    tenantId: string,
    now: Date,
  ): Promise<AttentionItem[]> {
    try {
      const companies = (
        await this.meiRepository.listLiveMeiCompanies(tenantId)
      ).slice(0, MEI_COMPANIES_CHECKED);
      const year = currentYear(now);
      const statuses: MeiYearStatus[] = [];
      for (const company of companies) {
        const result = await this.mei.year(tenantId, 'live', company.id, year, {
          fillOpeningDate: false,
        });
        if (!result.applicable) continue;
        statuses.push({
          companyName: company.legalName,
          status: result.figures.status,
          percentUsed: result.figures.percentUsed,
          revenue: result.figures.revenue.total,
          limit: result.figures.limit,
        });
      }
      return meiItems(statuses);
    } catch (error) {
      this.logger.warn({
        event: 'weekly_summary_mei_failed',
        tenantId,
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
  }

  /** The "restam N créditos" item; a failure here only leaves the line out. */
  private async creditsAttention(
    tenantId: string,
    now: Date,
  ): Promise<AttentionItem | null> {
    try {
      const status = await this.usage.status(tenantId);
      // A shared workspace has no balance of its own, and an unlimited plan never runs out.
      if (status.shared || status.unlimited) return null;
      const remaining = status.included_remaining + status.avulsoBalance;
      const perDay = this.settings.isOn('creditsForecast')
        ? await this.pace.perDay(tenantId, now)
        : null;
      return creditsItem({
        included: status.period.included,
        remaining,
        perDay,
      });
    } catch (error) {
      this.logger.warn({
        event: 'weekly_summary_credits_failed',
        tenantId,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  private weeklyMessage(
    reader: AuthUser,
    data: {
      issued: WeekIssued;
      previous: WeekIssued;
      topCustomers: Array<{ name: string; totalCents: number }>;
      attention: AttentionItem[];
      workspace: { name: string; readerIds: Set<string> };
    },
    week: ReturnType<typeof brtWeekWindow>,
  ): RenderedEmail {
    const two = (n: number) => String(n).padStart(2, '0');
    const day = (d: { day: number; month: number }) =>
      `${two(d.day)}/${two(d.month)}`;
    const token = this.preferences.unsubscribeToken(reader.id);
    const unsubscribeUrl = `${this.origin()}/unsubscribe?token=${encodeURIComponent(token)}`;
    const money = (cents: number, fraction: 0 | 2) =>
      new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
        minimumFractionDigits: fraction,
        maximumFractionDigits: fraction,
      })
        .format(cents / 100)
        // A plain space: the amount ends up in the subject line.
        .replace(/\s/g, ' ');
    const { issued, previous } = data;
    const email = weeklySummaryEmail({
      name: reader.name,
      ...(data.workspace.readerIds.has(reader.id)
        ? { workspaceName: data.workspace.name }
        : {}),
      weekLabel: `${day(week.firstDay)} – ${day(week.lastDay)}`,
      attention: data.attention.map((item) => this.attentionLine(item)),
      dashboardUrl: this.page(''),
      unsubscribeUrl,
      ...(issued.count > 0
        ? {
            stats: {
              count: issued.count,
              total: money(issued.totalCents, 0),
              countChange: changeBetween(issued.count, previous.count),
              valueChange: changeBetween(
                issued.totalCents,
                previous.totalCents,
              ),
              byType: issued.byType.map((row) => ({
                label: TYPE_LABEL[row.type],
                count: row.count,
                total: money(row.totalCents, 2),
              })),
              byCompany: issued.byCompany.map((row) => ({
                name: row.name,
                count: row.count,
                total: money(row.totalCents, 2),
              })),
              topCustomers: data.topCustomers.map((row) => ({
                name: shortName(row.name),
                total: money(row.totalCents, 2),
              })),
            },
          }
        : {}),
    });
    const from = this.config.get<string>('WEEKLY_SUMMARY_FROM');
    return {
      ...email,
      // Without it, the provider sends from EMAIL_FROM.
      ...(from ? { from } : {}),
      replyTo: this.config.get<string>(
        'WEEKLY_SUMMARY_REPLY_TO',
        'pedro@corvo.tech',
      ),
      headers: this.unsubscribeHeaders(token, unsubscribeUrl),
    };
  }

  /**
   * List-Unsubscribe lets mail apps show their own "unsubscribe" button. The one-click form needs
   * an https address that accepts a POST: the API route. Without PUBLIC_API_URL (self-hosting is
   * off anyway) only the page link is offered.
   */
  private unsubscribeHeaders(
    token: string,
    pageUrl: string,
  ): Record<string, string> {
    const api = this.config.get<string>('PUBLIC_API_URL');
    if (!api) return { 'List-Unsubscribe': `<${pageUrl}>` };
    const prefix = (this.config.get<string>('API_PREFIX') ?? 'v1').replace(
      /^\/+|\/+$/g,
      '',
    );
    const oneClick = `${api.replace(/\/+$/, '')}/${prefix}/email-preferences/weekly-summary/unsubscribe?token=${encodeURIComponent(token)}`;
    return {
      'List-Unsubscribe': `<${oneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
  }

  private attentionLine(item: AttentionItem): {
    text: string;
    url?: string;
  } {
    switch (item.kind) {
      case 'rejected':
        return {
          text: `${plural(item.count, 'nota rejeitada', 'notas rejeitadas')}`,
          url: this.page('invoices?filter=rejected'),
        };
      case 'manual-review':
        return {
          text: `${plural(item.count, 'nota em revisão manual', 'notas em revisão manual')}`,
          url: this.page('invoices?filter=manual_review'),
        };
      case 'certificate':
        return {
          text: certificateText(item.companyName, item.days, item.expired),
          url: this.page('companies'),
        };
      case 'certificates-more':
        return {
          text: `+ ${plural(item.count, 'certificado vencendo', 'certificados vencendo')}`,
          url: this.page('companies'),
        };
      case 'mei':
        return {
          text: `MEI ${item.companyName}: ${item.percent.toLocaleString('pt-BR')}% do teto do ano (${reais(item.revenue)} de ${reais(item.limit)})`,
          url: this.page('companies'),
        };
      case 'mei-more':
        return {
          text: `+ ${plural(item.count, 'empresa MEI perto do teto', 'empresas MEI perto do teto')}`,
          url: this.page('companies'),
        };
      case 'credits':
        return {
          text:
            item.remaining <= 0
              ? 'Suas notas de serviço acabaram'
              : `Restam ${plural(item.remaining, 'nota de serviço', 'notas de serviço')}${
                  item.weeksLeft
                    ? `; no seu ritmo, acabam em ~${plural(item.weeksLeft, 'semana', 'semanas')}`
                    : ''
                }`,
          url: this.page('billing'),
        };
    }
  }
}

const plural = (n: number, one: string, many: string): string =>
  `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;

const MEI_COMPANIES_CHECKED = 20;

/** "R$ 68.040": whole reais, the headline kind of number. */
const reais = (amount: number): string =>
  `R$ ${Math.round(amount).toLocaleString('pt-BR')}`;

/** "vence em 1 dia", "vence hoje", "venceu hoje", "venceu há 3 dias". */
export function certificateText(
  companyName: string,
  days: number,
  expired: boolean,
): string {
  const label = `Certificado A1 de ${companyName}`;
  if (!expired)
    return days <= 0
      ? `${label} vence hoje`
      : `${label} vence em ${plural(days, 'dia', 'dias')}`;
  return days >= 0
    ? `${label} venceu hoje`
    : `${label} venceu há ${plural(-days, 'dia', 'dias')}`;
}
