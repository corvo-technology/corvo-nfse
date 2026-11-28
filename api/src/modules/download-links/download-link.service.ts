import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import {
  hashDownloadToken,
  isDownloadTokenShape,
  newDownloadToken,
} from './download-token';
import {
  DownloadLinkRepository,
  type DownloadLinkKind,
  type DownloadLinkRecord,
} from './infra/download-link.repository';

/** Where the e-mail points: the page of the note and the two files, all served by the API. */
export interface DownloadLinkUrls {
  page: string;
  pdf: string;
  xml: string;
}

export interface NoteRef {
  tenantId: string;
  environment: ExecutionEnvironment;
  kind: DownloadLinkKind;
  invoiceId: string;
}

/**
 * The permanent download link of a note. Created the first time an e-mail needs it and reused by
 * every later e-mail; `revoke` replaces it (the old address then says it was replaced). The database keeps the hash (what the public route searches) and the encrypted token
 * (what rebuilds the address).
 */
@Injectable()
export class DownloadLinkService {
  constructor(
    private readonly links: DownloadLinkRepository,
    private readonly cipher: SecretsCipherService,
    private readonly config: ConfigService,
  ) {}

  /** The addresses of the note, creating the link when there is none. */
  async urlsFor(note: NoteRef): Promise<DownloadLinkUrls> {
    const existing = await this.links.findActive(
      note.tenantId,
      note.kind,
      note.invoiceId,
    );
    if (existing)
      return this.urls(this.cipher.decrypt(existing.tokenCiphertext));
    const token = newDownloadToken();
    const stored = await this.links.insert({
      ...note,
      tokenHash: hashDownloadToken(token),
      tokenCiphertext: this.cipher.encrypt(token),
    });
    if (stored) return this.urls(token);
    // Another process made the link first: use its.
    const winner = await this.links.findActive(
      note.tenantId,
      note.kind,
      note.invoiceId,
    );
    if (!winner) throw new Error('Download link could not be created');
    return this.urls(this.cipher.decrypt(winner.tokenCiphertext));
  }

  /**
   * Replaces the link of the note: the old address stops working and the next e-mail makes a new one
   * (`urlsFor` creates it then). A note that never had a link has nothing to revoke.
   */
  revoke(
    note: Pick<NoteRef, 'tenantId' | 'kind' | 'invoiceId'>,
  ): Promise<void> {
    return this.links.revokeActive(note.tenantId, note.kind, note.invoiceId);
  }

  /** The note a token opens, or null when the token is unknown, malformed or revoked. */
  async resolve(token: string): Promise<DownloadLinkRecord | null> {
    if (!isDownloadTokenShape(token)) return null;
    return this.links.findActiveByTokenHash(hashDownloadToken(token));
  }

  private urls(token: string): DownloadLinkUrls {
    const origin = this.config.get<string>('PUBLIC_API_URL');
    if (!origin)
      throw new Error('PUBLIC_API_URL is required to build download links');
    const base = `${new URL(origin).origin}/d/${token}`;
    return { page: base, pdf: `${base}/pdf`, xml: `${base}/xml` };
  }
}
