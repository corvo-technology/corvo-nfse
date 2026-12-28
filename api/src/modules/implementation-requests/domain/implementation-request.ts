/** A company asking for Corvo to be installed on its own server. */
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

/** Where the conversation with the company stands. Every request starts as `new`. */
export const REQUEST_STATUSES = ['new', 'talking', 'won', 'discarded'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** A stored request, as the platform admin sees it. */
export type StoredImplementationRequest = {
  id: string;
  createdAt: Date;
  name: string;
  company: string;
  email: string;
  whatsapp: string | null;
  issues: IssuedDocument[];
  volume: MonthlyVolume | null;
  server: ServerAnswer | null;
  status: RequestStatus;
  statusChangedAt: Date;
};
