import type { MigrationInterface, QueryRunner } from 'typeorm';

interface Seed {
  status: 'idea' | 'planned' | 'launched';
  launchedAt: string | null;
  titlePt: string;
  descriptionPt: string;
  titleEn: string;
  descriptionEn: string;
}

/** The first items of the roadmap, chosen by the owner. `launched` ones carry the month they came out. */
const SEED: Seed[] = [
  {
    status: 'planned',
    launchedAt: null,
    titlePt: 'NFS-e para empresas do Lucro Presumido',
    descriptionPt:
      'Emitir NFS-e também para empresas tributadas pelo Lucro Presumido, além do MEI e do Simples Nacional.',
    titleEn: 'NFS-e for Lucro Presumido companies',
    descriptionEn:
      'Issue NFS-e for companies taxed under Lucro Presumido, besides MEI and Simples Nacional.',
  },
  {
    status: 'planned',
    launchedAt: null,
    titlePt: 'Importar vendas de marketplaces em NF-e (TikTok Shop e outros)',
    descriptionPt:
      'Trazer as vendas dos marketplaces e emitir a NF-e com o intermediador já preenchido.',
    titleEn: 'Import marketplace sales as NF-e (TikTok Shop and others)',
    descriptionEn:
      'Bring in the sales from marketplaces and issue the NF-e with the intermediary already filled in.',
  },
  {
    status: 'planned',
    launchedAt: null,
    titlePt: 'NFC-e em mais estados',
    descriptionPt:
      'Hoje a NFC-e funciona em SP, GO e RJ. Vamos ampliar a lista.',
    titleEn: 'NFC-e in more states',
    descriptionEn:
      'NFC-e works today in SP, GO and RJ. We will extend the list.',
  },
  {
    status: 'idea',
    launchedAt: null,
    titlePt: 'NF-e e NFC-e para Lucro Presumido e Lucro Real',
    descriptionPt:
      'Emitir NF-e e NFC-e também para empresas do Lucro Presumido e do Lucro Real.',
    titleEn: 'NF-e and NFC-e for Lucro Presumido and Lucro Real',
    descriptionEn:
      'Issue NF-e and NFC-e for Lucro Presumido and Lucro Real companies too.',
  },
  {
    status: 'launched',
    launchedAt: '2026-12-01T00:00:00Z',
    titlePt: 'Alíquotas do IBPT automáticas na NF-e',
    descriptionPt:
      'A NF-e busca sozinha os tributos aproximados do IBPT para cada produto.',
    titleEn: 'Automatic IBPT rates on the NF-e',
    descriptionEn:
      'The NF-e looks up the IBPT approximate taxes of each product by itself.',
  },
  {
    status: 'launched',
    launchedAt: '2026-12-01T00:00:00Z',
    titlePt: 'Modo escritório para contadores',
    descriptionPt:
      'Um só acesso para o contador cuidar das empresas dos seus clientes.',
    titleEn: 'Office mode for accountants',
    descriptionEn:
      'A single login for the accountant to take care of the companies of the clients.',
  },
  {
    status: 'launched',
    launchedAt: '2026-11-01T00:00:00Z',
    titlePt: 'NF-e e NFC-e para MEI e Simples Nacional',
    descriptionPt: 'Emissão de NF-e e NFC-e para MEI e Simples Nacional.',
    titleEn: 'NF-e and NFC-e for MEI and Simples Nacional',
    descriptionEn: 'NF-e and NFC-e issuing for MEI and Simples Nacional.',
  },
];

/**
 * Initial roadmap items. Runs only while the table is empty, so a database where the owner already
 * curated the list never gets them back. `down` leaves the data alone (the tables go in the previous one).
 */
export class SeedRoadmapItems1797000000001 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    const options = runner.connection.options;
    const s = runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
    const existing = (await runner.query(
      `SELECT 1 FROM ${s}.roadmap_items LIMIT 1`,
    )) as unknown[];
    if (existing.length > 0) return;
    for (const item of SEED) {
      await runner.query(
        `INSERT INTO ${s}.roadmap_items
           (status, title_pt, description_pt, title_en, description_en, launched_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          item.status,
          item.titlePt,
          item.descriptionPt,
          item.titleEn,
          item.descriptionEn,
          item.launchedAt,
        ],
      );
    }
  }

  async down(): Promise<void> {
    // Nothing to undo: the items belong to the owner once they exist.
  }
}
