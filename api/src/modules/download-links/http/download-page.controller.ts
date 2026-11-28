import { Controller, Get, Logger, Param, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { RawResponse } from '@/shared/http/response.interceptor';
import { DownloadPageService } from '../download-page.service';
import {
  CANCELLED_MESSAGE,
  DOWNLOAD_PAGE_CSP,
  INVALID_LINK_MESSAGE,
  UNAVAILABLE_MESSAGE,
} from './download-page.messages';

const MINUTE_MS = 60_000;

function safeHeaders(res: Response): void {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', DOWNLOAD_PAGE_CSP);
  res.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * The permanent link of an invoice e-mail, served on the API address only (outside `/v1`): each
 * button of the e-mail opens `/d/<token>/pdf` or `/d/<token>/xml`, which redirects to a short-lived
 * signed address of the file. Nothing here is part of the public API contract, so it stays out of
 * the OpenAPI document.
 */
@ApiExcludeController()
@PublicRoute()
@RawResponse()
@Controller('d')
export class DownloadPageController {
  private readonly logger = new Logger(DownloadPageController.name);

  constructor(private readonly pages: DownloadPageService) {}

  /** E-mails sent before the page was removed still point here: take them to the PDF. */
  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  page(@Param('token') token: string, @Res() res: Response): void {
    safeHeaders(res);
    res.redirect(302, `/d/${encodeURIComponent(token)}/pdf`);
  }

  @Get(':token/pdf')
  @Throttle({ default: { limit: 30, ttl: MINUTE_MS } })
  pdf(@Param('token') token: string, @Res() res: Response): Promise<void> {
    return this.file(token, 'pdf', res);
  }

  @Get(':token/xml')
  @Throttle({ default: { limit: 30, ttl: MINUTE_MS } })
  xml(@Param('token') token: string, @Res() res: Response): Promise<void> {
    return this.file(token, 'xml', res);
  }

  private async file(
    token: string,
    format: 'pdf' | 'xml',
    res: Response,
  ): Promise<void> {
    safeHeaders(res);
    try {
      const found = await this.pages.fileUrl(token, format);
      if (found === 'not-found') {
        res.status(404).send(INVALID_LINK_MESSAGE);
        return;
      }
      if (found === 'closed') {
        res.status(410).send(CANCELLED_MESSAGE);
        return;
      }
      res.redirect(302, found.url);
    } catch (error: unknown) {
      this.logger.warn(
        { err: error },
        'Download link: the file is unavailable',
      );
      res.status(503).send(UNAVAILABLE_MESSAGE);
    }
  }
}
