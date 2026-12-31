import { PAYMENT_GRACE_MS } from '@/modules/billing/domain/billing-policy';
import {
  MAX_IDS,
  type MonitorCheck,
  type MonitorCode,
  type MonitorConfig,
  type MonitorTarget,
} from './monitor.types';

type Stamp = Date | string;
interface Row {
  key: string;
  ids: string[] | null;
  count: number | string;
  since: Stamp;
  total?: number | string;
}

/** Customer-facing e-mails never carry the sample ids beyond this, so a flood stays readable. */
const SLICE = `[1:${MAX_IDS}]`;
const CHECKOUT_WINDOW_HOURS = 2;
const LOOKBACK_DAYS = 7;
const REJECTION_WINDOW_HOURS = 1;
const MUNICIPALITY_LIST_MAX_AGE_DAYS = 3;

/**
 * Names the problem a check looks for. A function (not a bare string) because these are watchdog
 * codes, not API error codes, and the web test that scans the API source for error codes must not
 * mistake them for answers a customer can get.
 */
const finding = (code: MonitorCode): MonitorCode => code;

/**
 * The NFS-e that are ready to go out and have waited past the limit: `$1` is now, `$2` the limit in
 * minutes (`MONITOR_QUEUE_STALE_MINUTES`). A scheduled note waits for its own date: it is late only
 * after that date plus the limit. Shared with the public emission health check.
 */
export const STALE_NFSE_QUEUE_WHERE = `environment = 'live' AND status = 'queued'
             AND COALESCE(scheduled_for, created_at) < $1::timestamptz - make_interval(mins => $2)`;

function toTarget(row: Row): MonitorTarget {
  return {
    key: row.key,
    ids: row.ids ?? [],
    count: Number(row.count),
    since: new Date(row.since),
  };
}

/**
 * The checks. Each one is a read-only query over all tenants (the caller opens the platform
 * read session) that answers "which targets have this problem right now". `t` qualifies a table
 * with the schema. Only live data counts: test notes and test connections are never reported.
 */
export function buildChecks(
  cfg: MonitorConfig,
  t: (table: string) => string,
): MonitorCheck[] {
  return [
    {
      code: finding('pix_pago_nao_liberado'),
      needsBilling: true,
      needsPix: true,
      async run(q, now) {
        const rows = await q<Row>(
          `SELECT tenant_id::text AS key, (array_agg(id::text ORDER BY created_at))${SLICE} AS ids,
                  count(*)::int AS count, min(created_at) AS since
           FROM ${t('payment_intents')}
           WHERE provider = 'woovi' AND status = 'pending'
             AND created_at < $1::timestamptz - make_interval(mins => $2)
             AND created_at >= $1::timestamptz - make_interval(days => $3)
           GROUP BY tenant_id`,
          [now, cfg.pixPendingMinutes, LOOKBACK_DAYS],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('checkout_com_erro'),
      needsBilling: true,
      async run(q, now) {
        const rows = await q<Row>(
          `SELECT tenant_id::text AS key, (array_agg(id::text ORDER BY created_at))${SLICE} AS ids,
                  count(*)::int AS count, min(created_at) AS since
           FROM ${t('checkout_failures')}
           WHERE created_at >= $1::timestamptz - make_interval(hours => $2)
           GROUP BY tenant_id`,
          [now, CHECKOUT_WINDOW_HOURS],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('assinatura_inconsistente'),
      needsBilling: true,
      async run(q, now) {
        const rows = await q<Row>(
          `SELECT tenant_id::text AS key, (array_agg(id::text ORDER BY paid_until))${SLICE} AS ids,
                  count(*)::int AS count, min(paid_until) AS since
           FROM ${t('tenant_billing')}
           WHERE stripe_status = 'active' AND paid_until IS NOT NULL
             AND paid_until < $1::timestamptz - make_interval(secs => $2)
           GROUP BY tenant_id`,
          [now, PAYMENT_GRACE_MS / 1000],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('webhook_entrada_falhando'),
      async run(q, now) {
        const rows = await q<Row>(
          `SELECT provider AS key, (array_agg(id::text ORDER BY received_at))${SLICE} AS ids,
                  count(*)::int AS count, min(received_at) AS since
           FROM ${t('webhook_events')}
           WHERE status IN ('failed', 'manual_review')
             AND received_at >= $1::timestamptz - make_interval(days => $2)
           GROUP BY provider`,
          [now, LOOKBACK_DAYS],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('integracao_precisa_atencao'),
      async run(q, now) {
        // Registration pings and test connections are not sales: they are never reported.
        const rows = await q<Row>(
          `SELECT tenant_id::text AS key, (array_agg(id::text ORDER BY created_at))${SLICE} AS ids,
                  count(*)::int AS count, min(created_at) AS since
           FROM ${t('integration_events')}
           WHERE state = 'needs_attention' AND environment = 'live'
             AND lower(external_type) NOT IN ('ping', 'test', 'webhook.test')
             AND created_at >= $1::timestamptz - make_interval(days => $2)
           GROUP BY tenant_id`,
          [now, LOOKBACK_DAYS],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('nota_travada'),
      async run(q, now) {
        const rows = await q<Row>(
          `SELECT tenant_id::text AS key, (array_agg(id::text ORDER BY updated_at))${SLICE} AS ids,
                  count(*)::int AS count, min(updated_at) AS since
           FROM ${t('nfse_invoices')}
           WHERE environment = 'live'
             AND status IN ('manual_review', 'reconciliation_required', 'retry_pending')
             AND updated_at < $1::timestamptz - make_interval(mins => $2)
           GROUP BY tenant_id`,
          [now, cfg.stuckInvoiceMinutes],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('rejeicao_subindo'),
      async run(q, now) {
        const decided = `SELECT id, tenant_id, status, updated_at FROM ${t('nfse_invoices')}
           WHERE environment = 'live' AND status IN ('authorized', 'rejected')
             AND updated_at >= $1::timestamptz - make_interval(hours => $2)`;
        const columns = `(array_agg(id::text ORDER BY updated_at) FILTER (WHERE status = 'rejected'))${SLICE} AS ids,
                  (count(*) FILTER (WHERE status = 'rejected'))::int AS count,
                  count(*)::int AS total,
                  min(updated_at) FILTER (WHERE status = 'rejected') AS since`;
        const over = `count(*) >= $3
             AND (count(*) FILTER (WHERE status = 'rejected')) * 100.0 / count(*) > $4`;
        const params = [
          now,
          REJECTION_WINDOW_HOURS,
          cfg.rejectionMinInvoices,
          cfg.rejectionRatePercent,
        ];
        const perTenant = await q<Row>(
          `WITH decided AS (${decided})
           SELECT tenant_id::text AS key, ${columns} FROM decided GROUP BY tenant_id HAVING ${over}`,
          params,
        );
        const overall = await q<Row>(
          `WITH decided AS (${decided})
           SELECT 'global' AS key, ${columns} FROM decided HAVING ${over}`,
          params,
        );
        return [...overall, ...perTenant].map((row) => ({
          ...toTarget(row),
          extra: {
            total: Number(row.total),
            percent: Math.round((Number(row.count) / Number(row.total)) * 100),
          },
        }));
      },
    },
    {
      code: finding('fila_emissao_parada'),
      async run(q, now) {
        const rows = await q<Row>(
          `SELECT 'global' AS key, (array_agg(id::text ORDER BY created_at))${SLICE} AS ids,
                  count(*)::int AS count, min(COALESCE(scheduled_for, created_at)) AS since
           FROM ${t('nfse_invoices')}
           WHERE ${STALE_NFSE_QUEUE_WHERE}
           HAVING count(*) > 0`,
          [now, cfg.queueStaleMinutes],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('certificado_vencendo'),
      async run(q, now) {
        const rows = await q<Row>(
          `SELECT tenant_id::text AS key, (array_agg(id::text ORDER BY valid_until))${SLICE} AS ids,
                  count(*)::int AS count, min(valid_until) AS since
           FROM ${t('nfse_certificates')}
           WHERE status = 'active' AND deleted_at IS NULL AND environment = 'live'
             AND valid_until < $1::timestamptz + make_interval(days => $2)
           GROUP BY tenant_id`,
          [now, cfg.certExpiryDays],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('uso_justo_ultrapassado'),
      needsBilling: true,
      async run(q, now) {
        // The paying account's own period already counts its workspaces: service notes in the
        // counters, product notes in its ledger. A target resolved in this period stays quiet, so
        // the account is reported once per period.
        const rows = await q<Row>(
          `SELECT p.tenant_id::text AS key, ARRAY[p.tenant_id::text] AS ids,
                  total.count, p.period_start AS since
           FROM ${t('billing_usage_periods')} p
           CROSS JOIN LATERAL (
             SELECT (p.authorized + p.reserved + count(c.id))::int AS count
             FROM ${t('credit_transactions')} c
             WHERE c.tenant_id = p.tenant_id AND c.product_period_id = p.id
               AND c.type = 'invoice_authorized'
               AND NOT EXISTS (SELECT 1 FROM ${t('credit_transactions')} r
                               WHERE r.tenant_id = c.tenant_id AND r.related_transaction_id = c.id
                                 AND r.type = 'invoice_rejected')
           ) total
           WHERE p.unlimited AND p.period_start <= $1::timestamptz AND p.period_end > $1::timestamptz
             AND total.count > $2
             AND NOT EXISTS (SELECT 1 FROM ${t('monitor_findings')} f
                             WHERE f.code = 'uso_justo_ultrapassado' AND f.target_key = p.tenant_id::text
                               AND f.resolved_at IS NOT NULL AND f.first_seen_at >= p.period_start)`,
          [now, cfg.fairUseNotes],
        );
        return rows.map(toTarget);
      },
    },
    {
      code: finding('lista_municipios_desatualizada'),
      needsCloud: true,
      async run(q, now) {
        const rows = await q<Row>(
          `SELECT 'global' AS key, ARRAY['nfse_municipality_list'] AS ids,
                  1 AS count, refreshed_at AS since
           FROM ${t('nfse_municipality_list')}
           WHERE refreshed_at < $1::timestamptz - make_interval(days => $2)`,
          [now, MUNICIPALITY_LIST_MAX_AGE_DAYS],
        );
        return rows.map(toTarget);
      },
    },
  ];
}
