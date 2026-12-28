import { randomUUID } from 'crypto';
import { NO_NOTE_LIMIT } from '@/modules/billing/domain/billing-policy';

/** `free` is the internal "no plan" placeholder (0 notes, not purchasable). */
export type PaidPlanSlug = 'solo' | 'equipe' | 'empresa' | 'escala';
/** `self-hosted` is the single plan of a self-hosted instance: it exists for the link, not for limits. */
export type PlanSlug = 'free' | 'self-hosted' | PaidPlanSlug;

export type SupportTier = 'community' | 'email' | 'priority';
export type BillingCycle = 'monthly' | 'annual';

export interface PlanProps {
  id: string;
  slug: PlanSlug;
  name: string;
  description: string;
  monthlyCreditAllowance: number; // PRIMARY identifier: service notes (NFS-e)
  /** NF-e and NFC-e together, per period. */
  productNoteAllowance: number;
  /** No limit of notes of any type; the allowances are then not enforced. */
  unlimitedNotes: boolean;
  dailyLimit: number | null;
  maxActiveCompanies: number;
  creditUnitPriceCents: number; // overage per credit
  throughputRps: number;
  includesWebhooks: boolean;
  includesXmlDownload: boolean;
  includesPdfDownload: boolean;
  includesApiKeys: boolean;
  supportTier: SupportTier;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type CreatePlanInput = Omit<
  PlanProps,
  'id' | 'createdAt' | 'updatedAt' | 'productNoteAllowance' | 'unlimitedNotes'
> & { productNoteAllowance?: number; unlimitedNotes?: boolean };

export class Plan {
  private constructor(private readonly props: PlanProps) {}

  static create(input: CreatePlanInput): Plan {
    if (!input.slug) {
      throw new Error('Plan.slug is required');
    }
    if (input.monthlyCreditAllowance < 0) {
      throw new Error('Plan.monthlyCreditAllowance must be >= 0');
    }
    if (input.maxActiveCompanies < 0) {
      throw new Error('Plan.maxActiveCompanies must be >= 0');
    }
    if (input.throughputRps <= 0) {
      throw new Error('Plan.throughputRps must be positive');
    }
    if (input.creditUnitPriceCents < 0) {
      throw new Error('Plan.creditUnitPriceCents must be >= 0');
    }
    const now = new Date();
    return new Plan({
      id: randomUUID(),
      ...input,
      productNoteAllowance: input.productNoteAllowance ?? 0,
      unlimitedNotes: input.unlimitedNotes ?? false,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: PlanProps): Plan {
    return new Plan(props);
  }

  get id(): string {
    return this.props.id;
  }
  get slug(): PlanSlug {
    return this.props.slug;
  }
  get name(): string {
    return this.props.name;
  }
  get description(): string {
    return this.props.description;
  }
  get monthlyCreditAllowance(): number {
    return this.props.monthlyCreditAllowance;
  }
  get productNoteAllowance(): number {
    return this.props.productNoteAllowance;
  }
  get unlimitedNotes(): boolean {
    return this.props.unlimitedNotes;
  }
  get dailyLimit(): number | null {
    return this.props.dailyLimit;
  }
  get maxActiveCompanies(): number {
    return this.props.maxActiveCompanies;
  }
  get creditUnitPriceCents(): number {
    return this.props.creditUnitPriceCents;
  }
  get throughputRps(): number {
    return this.props.throughputRps;
  }
  get includesWebhooks(): boolean {
    return this.props.includesWebhooks;
  }
  get includesXmlDownload(): boolean {
    return this.props.includesXmlDownload;
  }
  get includesPdfDownload(): boolean {
    return this.props.includesPdfDownload;
  }
  get includesApiKeys(): boolean {
    return this.props.includesApiKeys;
  }
  get supportTier(): SupportTier {
    return this.props.supportTier;
  }
  get active(): boolean {
    return this.props.active;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  isFree(): boolean {
    return this.props.slug === 'free';
  }

  isUnlimitedCompanies(): boolean {
    return this.props.maxActiveCompanies >= 999999;
  }

  hasDailyLimit(): boolean {
    return this.props.dailyLimit !== null;
  }

  toPublicView(): {
    slug: PlanSlug;
    name: string;
    description: string;
    monthlyAllowance: number;
    productNoteAllowance: number;
    unlimitedNotes: boolean;
    dailyLimit: number | null;
    maxActiveCompanies: number;
    throughputRps: number;
    includesWebhooks: boolean;
    includesXmlDownload: boolean;
    includesPdfDownload: boolean;
    includesApiKeys: boolean;
    supportTier: SupportTier;
  } {
    return {
      slug: this.props.slug,
      name: this.props.name,
      description: this.props.description,
      monthlyAllowance: this.publicAllowance(),
      productNoteAllowance: this.props.productNoteAllowance,
      unlimitedNotes: this.props.unlimitedNotes,
      dailyLimit: this.props.dailyLimit,
      maxActiveCompanies: this.props.maxActiveCompanies,
      throughputRps: this.props.throughputRps,
      includesWebhooks: this.props.includesWebhooks,
      includesXmlDownload: this.props.includesXmlDownload,
      includesPdfDownload: this.props.includesPdfDownload,
      includesApiKeys: this.props.includesApiKeys,
      supportTier: this.props.supportTier,
    };
  }

  toSnapshot(): PlanProps {
    return { ...this.props };
  }

  /** The old numeric field of an unlimited plan must never read as a ceiling already reached. */
  private publicAllowance(): number {
    return this.props.unlimitedNotes
      ? NO_NOTE_LIMIT
      : this.props.monthlyCreditAllowance;
  }

  toJSON(): PlanProps {
    return {
      ...this.toSnapshot(),
      monthlyCreditAllowance: this.publicAllowance(),
    };
  }
}
