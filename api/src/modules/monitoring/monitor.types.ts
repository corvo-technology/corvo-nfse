import type { PlatformQuery } from '@/modules/platform-admin/infra/platform-read-session';

export const MONITOR_CODES = [
  'pix_pago_nao_liberado',
  'checkout_com_erro',
  'assinatura_inconsistente',
  'webhook_entrada_falhando',
  'integracao_precisa_atencao',
  'nota_travada',
  'rejeicao_subindo',
  'fila_emissao_parada',
  'certificado_vencendo',
  'uso_justo_ultrapassado',
  'lista_municipios_desatualizada',
] as const;
export type MonitorCode = (typeof MONITOR_CODES)[number];

/**
 * How fast each problem must reach people. `urgente` is e-mailed as soon as it opens (and when it is
 * resolved); `pode_esperar` only goes in the daily digest.
 */
export const MONITOR_URGENCY: Record<MonitorCode, 'urgente' | 'pode_esperar'> =
  {
    pix_pago_nao_liberado: 'urgente',
    checkout_com_erro: 'urgente',
    assinatura_inconsistente: 'urgente',
    webhook_entrada_falhando: 'urgente',
    integracao_precisa_atencao: 'pode_esperar',
    nota_travada: 'urgente',
    rejeicao_subindo: 'urgente',
    fila_emissao_parada: 'urgente',
    certificado_vencendo: 'pode_esperar',
    // Only in the daily digest, once per period: it never blocks anyone.
    uso_justo_ultrapassado: 'pode_esperar',
    // One notice per occurrence: the digest tells each problem only once.
    lista_municipios_desatualizada: 'pode_esperar',
  };

export const DEFERRABLE_CODES = MONITOR_CODES.filter(
  (code) => MONITOR_URGENCY[code] === 'pode_esperar',
);

/** Everything the watchdog reads from the environment (see the MONITOR_* variables). */
export interface MonitorConfig {
  enabled: boolean;
  alertEmails: string[];
  repeatHours: number;
  pixPendingMinutes: number;
  stuckInvoiceMinutes: number;
  queueStaleMinutes: number;
  rejectionRatePercent: number;
  rejectionMinInvoices: number;
  certExpiryDays: number;
  /** Notes in one period above which an account on an unlimited plan is reported. */
  fairUseNotes: number;
  /** Billing checks run only when the deployment bills (cloud with at least one payment provider). */
  billingEnabled: boolean;
  /** Cloud deployment: the only one that refreshes the municipality list. */
  cloud: boolean;
  /** The Pix check needs Woovi among the allowed payment providers. */
  pixEnabled: boolean;
  /** Base of the web app, without a trailing slash (APP_URL already ends in /app). */
  appUrl: string;
}

/** One thing a check found wrong: a workspace, a provider or the whole platform. */
export interface MonitorTarget {
  /** Stable key of the target inside its code: a workspace id, a provider or `global`. */
  key: string;
  /** Internal ids of the records involved (at most MAX_IDS; `count` is the real total). */
  ids: string[];
  count: number;
  /** When the problem started (oldest record involved). */
  since: Date;
  /** Extra numbers for the message (for example the rejection rate). Never customer data. */
  extra?: Record<string, number | string>;
}

export interface MonitorCheck {
  code: MonitorCode;
  needsBilling?: boolean;
  needsPix?: boolean;
  needsCloud?: boolean;
  run(q: PlatformQuery, now: Date): Promise<MonitorTarget[]>;
}

export interface MonitorFinding {
  id: string;
  code: MonitorCode;
  targetKey: string;
  details: Record<string, unknown>;
  firstSeenAt: Date;
  lastSeenAt: Date;
  lastNotifiedAt: Date | null;
  resolvedAt: Date | null;
}

export const MAX_IDS = 20;
