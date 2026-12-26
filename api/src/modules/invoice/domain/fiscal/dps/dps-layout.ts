export type DpsLayoutStatus =
  'published' | 'homologated' | 'in_production' | 'restricted_and_scheduled';

export interface DpsLayout {
  readonly id: 'rtc-v1.01' | 'nt009-r1';
  readonly status: DpsLayoutStatus;
}

/** XML layout of the open-nfse library that serializes and validates each DPS layout. */
export const XML_LAYOUT: Record<DpsLayout['id'], 'v1.01' | 'nt009-r1'> = {
  'rtc-v1.01': 'v1.01',
  'nt009-r1': 'nt009-r1',
};

/**
 * Layouts eligible for assembly. Scheduled layouts additionally require
 * the environment and cutover policy enforced by the resolver and builder.
 */
export const ACTIVE_LAYOUTS: Record<string, DpsLayout> = {
  'rtc-v1.01': { id: 'rtc-v1.01', status: 'in_production' },
  // Restricted XSD available; production XSD pending, rollout scheduled via auto.
  'nt009-r1': { id: 'nt009-r1', status: 'restricted_and_scheduled' },
};

/**
 * Default instant when production switches from rtc-v1.01 to nt009-r1.
 * The Receita enabled layout 1.02 in production on 2026-12-08 but keeps 1.01
 * accepted in parallel (transition period, end date still undefined) and only
 * recommends adapting by 2027-01-01. The default follows the project decision
 * (same as the production deploy), not the earliest date the Receita accepts,
 * so a self-hosted instance does not switch layout before its time.
 */
export const DEFAULT_NT009_CUTOVER_AT = '2027-01-01T00:00:00-03:00';
export type ConfiguredDpsLayout = DpsLayout['id'] | 'auto';
export interface DpsLayoutPolicy {
  readonly cutoverAt?: string;
}

/** Resolve for each emission, using its dhEmi rather than process startup time. */
export function resolveDpsLayout({
  configured,
  sefinEnvironment,
  cutoverAt = DEFAULT_NT009_CUTOVER_AT,
  at,
}: DpsLayoutPolicy & {
  configured: ConfiguredDpsLayout;
  sefinEnvironment: 'production' | 'restricted';
  at: Date;
}): DpsLayout['id'] {
  if (configured !== 'auto') return configured;
  if (sefinEnvironment === 'restricted') return 'nt009-r1';
  return at.getTime() >= new Date(cutoverAt).getTime()
    ? 'nt009-r1'
    : 'rtc-v1.01';
}

/**
 * The policy for a DPS that is being assembled to be sent `now`. The layout follows the Sefin that
 * receives the DPS, and from the cutover on every Sefin takes only the new layout, even for a note
 * whose dhEmi is older (created 31/12, sent 01/01). The dhEmi itself is never touched.
 */
export function layoutPolicyAt(
  policy: DpsLayoutPolicy,
  now: Date = new Date(),
): DpsLayoutPolicy {
  const cutover = new Date(policy.cutoverAt ?? DEFAULT_NT009_CUTOVER_AT);
  return now.getTime() >= cutover.getTime()
    ? { ...policy, cutoverAt: new Date(0).toISOString() }
    : policy;
}
