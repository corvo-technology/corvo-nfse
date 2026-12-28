/** A company asking for Corvo to be installed on its own server. Not stored: the e-mail is the record. */
export const ISSUED_DOCUMENTS = ['nfse', 'nfe', 'nfce'] as const;
export const MONTHLY_VOLUMES = [
  'up_to_500',
  '500_to_5000',
  'over_5000',
] as const;
export const SERVER_ANSWERS = ['yes', 'no', 'unknown'] as const;

export type IssuedDocument = (typeof ISSUED_DOCUMENTS)[number];
export type MonthlyVolume = (typeof MONTHLY_VOLUMES)[number];
export type ServerAnswer = (typeof SERVER_ANSWERS)[number];

export type ImplementationRequest = {
  name: string;
  company: string;
  email: string;
  /** National digits (area code and number), already normalized. */
  whatsapp?: string;
  issues: IssuedDocument[];
  volume?: MonthlyVolume;
  server?: ServerAnswer;
};
