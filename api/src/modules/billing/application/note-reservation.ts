import type { ICreditTransactionRepository } from '@/modules/credits/domain/credit-transaction.repository';
import type { CreateCreditTransaction } from '@/modules/credits/domain/credit-transaction';
import type { BillingUsageService } from './billing-usage.service';

/**
 * Reserves one note and writes its ledger row; the invoice lifecycle and the document ledger both
 * go through here. Call it inside the caller's transaction and billing lock.
 */
export async function reserveNote(
  usage: BillingUsageService,
  credits: ICreditTransactionRepository,
  tenantId: string,
  documentType: string,
  row: () => Promise<
    Omit<CreateCreditTransaction, 'periodId' | 'source' | 'tenantId'>
  >,
): Promise<void> {
  const funding = await usage.reserve(tenantId);
  const shared =
    typeof funding === 'object' && funding !== null ? funding : null;
  const entry = await row();
  const saved = await credits.save(
    {
      ...entry,
      tenantId,
      // null = the avulso balance paid. A shared row never counts as this workspace's avulso.
      periodId: shared
        ? shared.periodId
        : ((funding as string | null) ?? undefined),
      source: shared ? 'shared' : funding === null ? 'avulso' : undefined,
    },
    tenantId,
  );
  if (shared)
    await usage.recordPayer(
      tenantId,
      saved.id,
      shared,
      entry.amount,
      documentType,
    );
}
