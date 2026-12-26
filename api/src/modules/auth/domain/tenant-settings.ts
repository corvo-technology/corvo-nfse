export interface TenantSettings {
  id: string;
  tenantId: string;
  timezone: string;
  businessHoursStart: number;
  businessHoursEnd: number;
  businessDays: number[];
  /** Office mode: a proxy certificate issues for several companies. Off for every tenant by default. */
  proxyMode: boolean;
  /** Explicit default DPS series for new companies; null falls back to `effectiveDefaultDpsSeries`. */
  defaultDpsSeries: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The series a new company starts with: the tenant's explicit choice, else '2' in office mode and '1' otherwise. */
export function effectiveDefaultDpsSeries(
  settings: Pick<TenantSettings, 'proxyMode' | 'defaultDpsSeries'>,
): string {
  return settings.defaultDpsSeries ?? (settings.proxyMode ? '2' : '1');
}
