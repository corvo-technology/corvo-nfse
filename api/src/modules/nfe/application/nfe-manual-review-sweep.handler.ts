import { Injectable, OnModuleInit } from '@nestjs/common';
import { OutboxHandlerRegistry } from '@/modules/invoice/application/outbox-handler.registry';
import type { OutboxHandler } from '@/modules/invoice/domain/outbox-handler';
import type { OutboxMessage } from '@/modules/invoice/domain/outbox-message';
import {
  NFE_MANUAL_REVIEW_SWEEP,
  type NfeManualReviewSweepPayload,
} from '../domain/nfe-message-types';
import { NfeConsultService } from './nfe-consult.service';

/** `nfe.manual_review_sweep`: the query-only look at one note in manual review. */
@Injectable()
export class NfeManualReviewSweepHandler
  implements OutboxHandler, OnModuleInit
{
  readonly type = NFE_MANUAL_REVIEW_SWEEP;

  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly consult: NfeConsultService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { documentId, tenantId, autoDiscard } =
      message.payload as unknown as NfeManualReviewSweepPayload;
    await this.consult.sweepManualReview(
      documentId,
      tenantId,
      message.environment,
      autoDiscard === true,
    );
  }
}
