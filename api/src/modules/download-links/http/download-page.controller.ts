import { Controller, Get, Logger, Param, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { RawResponse } from '@/shared/http/response.interceptor';
import { DownloadPageService } from '../download-page.service';
import {
  DOWNLOAD_PAGE_CSP,
  renderDownloadPage,
  renderInvalidLinkPage,
  renderUnavailablePage,
} from './download-page.html';

const MINUTE_MS = 60_000;

function pageHeaders(res: Response): void {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', DOWNLOAD_PAGE_CSP);
  res.setHeader('Referrer-Policy', 'no-referrer');
}

/**
 * The permanent link of an invoice e-mail, served on the API address only (outside `/v1`): a small
 * page with the note and two buttons that redirect to a short-lived signed address of the file.
 * Nothing here is part of the public API contract, so it stays out of the OpenAPI document.
 */
@ApiExcludeController()
@PublicRoute()
@RawResponse()
@Controller('d')
export class DownloadPageController {
  private readonly logger = new Logger(DownloadPageController.name);

  constructor(private readonly pages: DownloadPageService) {}

  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: MINUTE_MS } })
  async page(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    pageHeaders(res);
    const view = await this.pages.view(token);
    if (!view) {
      res.status(404);
      return renderInvalidLinkPage();
    }
    return renderDownloadPage(view, token);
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
    pageHeaders(res);
    try {
      const found = await this.pages.fileUrl(token, format);
      if (found === 'not-found') {
        res.status(404).send(renderInvalidLinkPage());
        return;
      }
      // A cancelled note: back to its page, which says so.
      if (found === 'closed') {
        res.redirect(302, `/d/${encodeURIComponent(token)}`);
        return;
      }
      res.redirect(302, found.url);
    } catch (error: unknown) {
      this.logger.warn(
        { err: error },
        'Download link: the file is unavailable',
      );
      res.status(503).send(renderUnavailablePage());
    }
  }
}
