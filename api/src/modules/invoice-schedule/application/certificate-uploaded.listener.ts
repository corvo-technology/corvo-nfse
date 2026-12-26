import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  CERTIFICATE_UPLOADED,
  type CertificateUploadedEvent,
} from '@/shared/events/certificate-uploaded.events';
import { ScheduleService } from './schedule.service';

/** A new certificate puts back to work the schedules that paused because of the old one. */
@Injectable()
export class CertificateUploadedListener {
  private readonly logger = new Logger(CertificateUploadedListener.name);

  constructor(private readonly schedules: ScheduleService) {}

  @OnEvent(CERTIFICATE_UPLOADED)
  async handle(event: CertificateUploadedEvent): Promise<void> {
    const resumed = await this.schedules.resumeAfterCertificate(
      event.companyId,
      event.tenantId,
      event.environment,
    );
    if (resumed > 0)
      this.logger.log({
        event: 'invoice_schedules_resumed_after_certificate',
        tenantId: event.tenantId,
        companyId: event.companyId,
        resumed,
      });
  }
}
