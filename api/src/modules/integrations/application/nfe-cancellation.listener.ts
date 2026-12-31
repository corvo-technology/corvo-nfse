import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  NFE_CANCELLATION_REJECTED,
  type NfeCancellationRejected,
} from '@/shared/events/nfe-cancellation.events';
import { OperationEmitter } from './operation-emitter.service';

/** A refund whose NF-e could not be cancelled must not look done. */
@Injectable()
export class NfeCancellationListener {
  constructor(private readonly emitter: OperationEmitter) {}

  @OnEvent(NFE_CANCELLATION_REJECTED)
  handle(event: NfeCancellationRejected): Promise<void> {
    return this.emitter.cancellationRefused(event.tenantId, event.documentId);
  }
}
