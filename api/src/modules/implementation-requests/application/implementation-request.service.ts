import {
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '@/modules/email/application/email.service';
import { TurnstileVerificationService } from '@/modules/security/application/turnstile-verification.service';
import type { ImplementationRequest } from '../domain/implementation-request';
import { ImplementationRequestRepository } from '../domain/implementation-request.repository';
import { implementationRequestEmail } from './implementation-request-email';

/** The action the web widget declares; a token solved for something else is refused. */
export const TURNSTILE_ACTION = 'implementation_request';
/** Redis unreachable makes `add` wait forever: give up while the person is still there. */
export const ENQUEUE_TIMEOUT_MS = 10_000;

const unavailable = () =>
  new ServiceUnavailableException({
    code: 'IMPLEMENTATION_REQUEST_UNAVAILABLE',
    message: 'Requests cannot be received right now',
  });

/** Nothing here logs what the person typed: no name, e-mail or phone. */
@Injectable()
export class ImplementationRequestService {
  private readonly logger = new Logger(ImplementationRequestService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly turnstile: TurnstileVerificationService,
    private readonly email: EmailService,
    private readonly requests: ImplementationRequestRepository,
  ) {}

  /** The database is the record of a request; the e-mail only tells the team it arrived. */
  async submit(
    input: ImplementationRequest,
    proof: { token?: string; remoteIp?: string },
  ): Promise<void> {
    await this.assertHuman(proof);

    let stored: boolean;
    try {
      stored = await this.requests.insertUnlessRepeated(input);
    } catch (error) {
      this.logger.error({
        event: 'implementation_request_store_failed',
        error: error instanceof Error ? error.name : 'unknown',
      });
      throw unavailable();
    }
    // Sent twice: already stored and announced.
    if (stored) await this.announce(input);
  }

  /** Never fails the request: it is stored and shows in the admin even without the e-mail. */
  private async announce(input: ImplementationRequest): Promise<void> {
    const to = this.config.get<string>('IMPLEMENTATION_REQUEST_EMAIL')?.trim();
    if (!to) return;

    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.email.enqueueImplementationRequest(
          to,
          implementationRequestEmail(input),
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('enqueue timeout')),
            ENQUEUE_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error) {
      this.logger.error({
        event: 'implementation_request_enqueue_failed',
        error: error instanceof Error ? error.name : 'unknown',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async assertHuman(proof: { token?: string; remoteIp?: string }) {
    // The verification service itself accepts anything in development, as for the rest of the API.
    const development =
      this.config.get<{ nodeEnv?: string }>('app')?.nodeEnv === 'development';
    if (!proof.token && !development)
      throw new ForbiddenException({
        code: 'HUMAN_VERIFICATION_REQUIRED',
        message: 'Human verification required',
      });
    const result = await this.turnstile.verify({
      token: proof.token ?? '',
      remoteIp: proof.remoteIp,
    });
    if (
      !result.success ||
      (result.action && result.action !== TURNSTILE_ACTION)
    )
      throw new ForbiddenException({
        code: 'HUMAN_VERIFICATION_INVALID',
        message: 'Invalid or expired human verification',
      });
  }
}
