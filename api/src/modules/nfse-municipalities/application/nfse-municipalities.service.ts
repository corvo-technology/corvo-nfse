import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildMunicipalityRows,
  PanelRejectedError,
  toMunicipalityList,
  type MunicipalityList,
} from '../domain/municipality-list';
import { NfseMunicipalityListRepository } from '../infra/nfse-municipality-list.repository';
import { NfsePanelClient } from '../infra/panel.client';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The list shipped with the API (a copy of the site's file): the names and IBGE codes every panel
 * row must match, and the comparison base until the first good answer is saved.
 */
export const referenceList = (): MunicipalityList =>
  JSON.parse(
    readFileSync(join(__dirname, '../data/municipios-referencia.json'), 'utf8'),
  ) as MunicipalityList;

@Injectable()
export class NfseMunicipalitiesService {
  constructor(
    private readonly panel: NfsePanelClient,
    private readonly repository: NfseMunicipalityListRepository,
  ) {}

  /** The last good list, or null before the first one. */
  async current(): Promise<MunicipalityList | null> {
    const stored = await this.repository.get();
    return stored && toMunicipalityList(stored.rows, stored.panelDate);
  }

  /** Reads the panel and saves it if it passes every check; otherwise throws and keeps the last one. */
  async refresh(now = new Date()): Promise<MunicipalityList> {
    const snapshot = await this.panel.read();
    const reference = referenceList();
    const stored = await this.repository.get();
    const lastDate = stored?.panelDate ?? reference.source.date;
    const tomorrow = new Date(now.getTime() + DAY_MS)
      .toISOString()
      .slice(0, 10);
    if (snapshot.updatedOn < lastDate || snapshot.updatedOn > tomorrow)
      throw new PanelRejectedError(
        `Unexpected update date ${snapshot.updatedOn} (last good list: ${lastDate})`,
      );
    const rows = buildMunicipalityRows(
      snapshot.rows,
      reference.rows,
      stored?.rows ?? reference.rows,
    );
    await this.repository.save({ rows, panelDate: snapshot.updatedOn }, now);
    return toMunicipalityList(rows, snapshot.updatedOn);
  }
}
