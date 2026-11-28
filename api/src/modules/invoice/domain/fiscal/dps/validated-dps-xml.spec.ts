import {
  clearValidatedDpsXml,
  rememberValidatedDpsXml,
  wasDpsXmlValidated,
} from './validated-dps-xml';

describe('validated DPS XML memory', () => {
  beforeEach(() => clearValidatedDpsXml());

  it('finds the exact XML under the same layout', () => {
    rememberValidatedDpsXml('<DPS>a</DPS>', 'v1.01');
    expect(wasDpsXmlValidated('<DPS>a</DPS>', 'v1.01')).toBe(true);
  });

  it('does not find an XML that changed by one character', () => {
    rememberValidatedDpsXml('<DPS>a</DPS>', 'v1.01');
    expect(wasDpsXmlValidated('<DPS>b</DPS>', 'v1.01')).toBe(false);
  });

  it('does not find the same XML under another layout', () => {
    rememberValidatedDpsXml('<DPS>a</DPS>', 'v1.01');
    expect(wasDpsXmlValidated('<DPS>a</DPS>', 'nt009-r1')).toBe(false);
  });

  it('forgets an XML after 5 minutes', () => {
    rememberValidatedDpsXml('<DPS>a</DPS>', 'v1.01', 1_000);
    expect(wasDpsXmlValidated('<DPS>a</DPS>', 'v1.01', 1_000 + 299_000)).toBe(
      true,
    );
    expect(wasDpsXmlValidated('<DPS>a</DPS>', 'v1.01', 1_000 + 301_000)).toBe(
      false,
    );
  });

  it('keeps at most 500 XMLs, dropping the oldest first', () => {
    for (let i = 0; i < 501; i++)
      rememberValidatedDpsXml(`<DPS>${i}</DPS>`, 'v1.01');
    expect(wasDpsXmlValidated('<DPS>0</DPS>', 'v1.01')).toBe(false);
    expect(wasDpsXmlValidated('<DPS>500</DPS>', 'v1.01')).toBe(true);
  });
});
