import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { InvoiceCalculationService } from '@/modules/invoice/application/fiscal/invoice-calculation.service';
import type { CreateInvoiceDto } from '@/modules/invoice/http/invoice.dto';
import { NfseIssueInput } from '../dto/tool-input.dto';
import { invalidInput } from './tool-input-errors';
import {
  FOREIGN_TRADE_PROPERTY,
  NFSE_ISSUE_PROPERTIES,
  toCustomer,
  toForeignTrade,
} from './nfse-issue.tool';
import { McpToolError } from './tool-error';

export const NFSE_CALCULATE_TOOL = {
  name: 'nfse_calculate',
  description:
    'Calculate taxes before issuing, without issuing a document, reserving credits or creating a DPS. By default it is for an NFS-e (amount, service_code...). With type "nfe" or "nfce" it previews the taxes of goods for a Simples Nacional company: send company_id and the nfe object with items[] {ncm, cfop, quantity, unitPrice, origin?, tax? {csosn, pCredSN?}} (recipient and payments are not needed). Per item it returns vTotTrib and approximateTaxes (Lei 12.741/2012, IBPT table of the UF of the issuer: federal, state, municipal, total, percent, source, version), icmsSn with the credit of CSOSN 101 (pCredSN, vCredICMSSN; the company rate is set in nfe_settings_update) and ibsCbs (null while the NF-e does not require it), then totals and warnings. An NCM missing in the IBPT table gives a warning and no vTotTrib: Corvo never guesses a rate. nfse_issue and nfe_validate fill the same values in the note; values you send in the item win.',
  inputSchema: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: ['nfse', 'nfe', 'nfce'],
        default: 'nfse',
        description:
          'What to calculate: "nfse" (default, a service), "nfe" (goods, model 55) or "nfce" (sale to the consumer, model 65).',
      },
      nfe: {
        type: 'object',
        description:
          'Only with type "nfe" or "nfce": items[] {ncm, cfop, quantity, unitPrice, discount?, freight?, insurance?, other?, vTotTrib?, origin?, tax? {csosn, origin?, pCredSN?, vCredICMSSN?}}, same fields as the note; recipient and payments are optional here.',
      },
      company_id: { type: 'string' },
      company_tax_id: { type: 'string' },
      amount: { type: 'number' },
      deduction: {
        type: 'number',
        description:
          'Deduction from the ISS tax base in BRL, declared by the issuer.',
      },
      description: { type: 'string' },
      competence_date: { type: 'string' },
      service_code: { type: 'string' },
      municipality_code: { type: 'string' },
      customer: NFSE_ISSUE_PROPERTIES.customer,
      foreign_trade: FOREIGN_TRADE_PROPERTY,
    },
    required: [],
  },
} as const;

export function createNfseCalculateHandler(
  calculation: InvoiceCalculationService,
) {
  return async function nfseCalculateHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      NfseIssueInput,
      rawParams as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    if (params.services !== undefined || params.amount === undefined)
      throw new McpToolError(
        'Invalid input: nfse_calculate currently requires amount, not services',
      );
    const dto: CreateInvoiceDto = {
      companyId: params.company_id,
      companyTaxId: params.company_tax_id,
      amount: params.amount,
      discount: params.discount,
      deduction: params.deduction,
      competenceDate:
        params.competence_date ??
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Sao_Paulo',
        }).format(new Date()),
      customer: toCustomer(params.customer),
      service: {
        code: params.service_code,
        municipalityCode: params.municipality_code,
        description: params.description,
        serviceProfileId: params.service_profile_id,
        foreignTrade: toForeignTrade(params.foreign_trade),
      },
    };
    const outcome = await calculation.calculate(
      dto,
      ctx.tenantId,
      executionEnvironment(ctx),
    );
    if ('httpError' in outcome)
      throw new McpToolError(outcome.httpError.message);
    return outcome.response;
  };
}
