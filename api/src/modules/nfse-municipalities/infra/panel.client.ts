import { Injectable } from '@nestjs/common';
import { PANEL_COLUMNS, PanelRejectedError } from '../domain/municipality-list';
import { decodePanelTable } from './panel.decoder';

/**
 * The public panel "Monitoramento da Adesão dos Municípios à NFS-e", linked from the Portal da
 * NFS-e. It is a Power BI report published on the web, not an official API: it may change without
 * notice, and then the validation refuses the answer. The ids below come from the public link of
 * the report; none of them is a secret.
 */
const ENDPOINT =
  'https://wabi-brazil-south-b-primary-api.analysis.windows.net/public/reports/querydata?synchronous=true';
// Public: it is part of the report's published link.
const REPORT_KEY = '4d8a716c-37a4-4379-9e3a-2651375d2d82'; // gitleaks:allow
const DATASET_ID = '44f48639-d352-47cf-b5b2-74745a01c92a';
const REPORT_ID = 'd86dc062-28c8-452c-80f2-3da8cb616f22';
const MODEL_ID = 7121215;

const TIMEOUT_MS = 60_000;
/** The whole table is far below this. */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const ROW_WINDOW = 30_000;

export interface PanelSnapshot {
  /** Day the panel says its data was updated (YYYY-MM-DD). */
  updatedOn: string;
  rows: unknown[][];
}

function queryBody(entity: string, columns: readonly string[]): string {
  return JSON.stringify({
    version: '1.0.0',
    queries: [
      {
        Query: {
          Commands: [
            {
              SemanticQueryDataShapeCommand: {
                Query: {
                  Version: 2,
                  From: [{ Name: 'f', Entity: entity, Type: 0 }],
                  Select: columns.map((column) => ({
                    Column: {
                      Expression: { SourceRef: { Source: 'f' } },
                      Property: column,
                    },
                    Name: column,
                  })),
                },
                Binding: {
                  Primary: {
                    Groupings: [{ Projections: columns.map((_, i) => i) }],
                  },
                  DataReduction: {
                    DataVolume: 6,
                    Primary: { Window: { Count: ROW_WINDOW } },
                  },
                  Version: 1,
                },
              },
            },
          ],
        },
        QueryId: '',
        ApplicationContext: {
          DatasetId: DATASET_ID,
          Sources: [{ ReportId: REPORT_ID }],
        },
      },
    ],
    cancelQueries: [],
    modelId: MODEL_ID,
  });
}

async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const body: AsyncIterable<Uint8Array> | Uint8Array[] = response.body ?? [];
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES)
      throw new PanelRejectedError('The panel answer is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Power BI sends a date as epoch milliseconds (of the wall clock) or as an ISO text. */
function panelDay(value: unknown): string {
  const text =
    typeof value === 'string' ? /\d{4}-\d\d-\d\d/.exec(value)?.[0] : undefined;
  const date = new Date(typeof value === 'number' ? value : (text ?? NaN));
  if (Number.isNaN(date.getTime()))
    throw new PanelRejectedError('The panel has no update date');
  return date.toISOString().slice(0, 10);
}

@Injectable()
export class NfsePanelClient {
  private async query(
    entity: string,
    columns: readonly string[],
  ): Promise<unknown[][]> {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PowerBI-ResourceKey': REPORT_KEY,
      },
      body: queryBody(entity, columns),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok)
      throw new PanelRejectedError(`The panel answered ${response.status}`);
    return decodePanelTable(JSON.parse(await readLimited(response)), columns);
  }

  async read(): Promise<PanelSnapshot> {
    const [[updatedAt]] = await this.query('Atualizacao', ['DataHora']);
    const rows = await this.query('AcompanhamentoNFSe', PANEL_COLUMNS);
    return { updatedOn: panelDay(updatedAt), rows };
  }
}
