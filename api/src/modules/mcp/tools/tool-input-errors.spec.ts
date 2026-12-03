import { toMcpFieldNames } from './tool-input-errors';

describe('toMcpFieldNames', () => {
  it('writes the foreign trade fields with the MCP names', () => {
    const message =
      'service.foreignTrade: Tomador no exterior exige as informações de comércio exterior (regra E0330 da Sefin). Informe service.foreignTrade com: service.foreignTrade.serviceMode, service.foreignTrade.amountInCurrency, service.foreignTrade.supportMechanismProvider.';
    expect(toMcpFieldNames(message)).toBe(
      'foreign_trade: Tomador no exterior exige as informações de comércio exterior (regra E0330 da Sefin). Informe foreign_trade com: foreign_trade.service_mode, foreign_trade.amount_in_currency, foreign_trade.support_mechanism_provider.',
    );
  });

  it('leaves other messages untouched', () => {
    expect(toMcpFieldNames('customer.name is required')).toBe(
      'customer.name is required',
    );
  });
});
