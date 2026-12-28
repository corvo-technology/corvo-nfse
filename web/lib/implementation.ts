import { SITE_URL, pageUrl, type SeoLocale } from "@/lib/seo";

/** The page where a company asks for Corvo to be installed on its own server. Cloud only. */
export const IMPLEMENTATION_PATH = "/implementation";

export const ISSUES = ["nfse", "nfe", "nfce"] as const;
export const VOLUMES = ["up_to_500", "500_to_5000", "over_5000"] as const;
export const SERVERS = ["yes", "no", "unknown"] as const;
export const IMPLEMENTATION_FAQ = ["monthly", "updates", "support", "own"] as const;
/** Same value the API expects (implementation-request.service.ts). */
export const TURNSTILE_ACTION = "implementation_request";

export interface ImplementationValues {
  name: string;
  company: string;
  email: string;
  whatsapp: string;
  issues: (typeof ISSUES)[number][];
  volume: (typeof VOLUMES)[number] | "";
  server: (typeof SERVERS)[number] | "";
}

export const EMPTY_VALUES: ImplementationValues = { name: "", company: "", email: "", whatsapp: "", issues: [], volume: "", server: "" };

export type ImplementationField = "name" | "company" | "email" | "whatsapp" | "issues";
export type FieldError = "name" | "company" | "email" | "emailInvalid" | "whatsapp" | "issues";
/** In the order the fields appear, so the first one with an error gets the focus. */
export const FIELD_ORDER: ImplementationField[] = ["name", "company", "email", "whatsapp", "issues"];

const PLAIN_EMAIL = /^[^\s<>(),;:"\\[\]@]+@[^\s<>(),;:"\\[\]@]+\.[^\s<>(),;:"\\[\]@.]{2,}$/;

/** The API's rule (api/src/modules/implementation-requests/domain/brazilian-phone.ts). */
export function isBrazilianPhone(value: string): boolean {
  const text = value.trim();
  if (!/^\+?[\d ().-]+$/.test(text)) return false;
  let digits = text.replace(/\D/g, "");
  const withCountry = digits.startsWith("55") && digits.length >= 12;
  if (text.startsWith("+") && !withCountry) return false;
  if (withCountry) digits = digits.slice(2);
  return /^[1-9]{2}(9\d{8}|[2-5]\d{7})$/.test(digits);
}

export function validateImplementation(values: ImplementationValues): Partial<Record<ImplementationField, FieldError>> {
  const errors: Partial<Record<ImplementationField, FieldError>> = {};
  if (!values.name.trim()) errors.name = "name";
  if (!values.company.trim()) errors.company = "company";
  const email = values.email.trim();
  if (!email) errors.email = "email";
  else if (!PLAIN_EMAIL.test(email)) errors.email = "emailInvalid";
  if (values.whatsapp.trim() && !isBrazilianPhone(values.whatsapp)) errors.whatsapp = "whatsapp";
  if (values.issues.length === 0) errors.issues = "issues";
  return errors;
}

/** The body of `POST /v1/public/implementation-requests`: empty optional fields are left out. */
export function implementationBody(values: ImplementationValues, turnstileToken?: string) {
  const whatsapp = values.whatsapp.trim();
  return {
    name: values.name.trim(),
    company: values.company.trim(),
    email: values.email.trim(),
    issues: ISSUES.filter((id) => values.issues.includes(id)),
    ...(whatsapp ? { whatsapp } : {}),
    ...(values.volume ? { volume: values.volume } : {}),
    ...(values.server ? { server: values.server } : {}),
    ...(turnstileToken ? { turnstileToken } : {}),
  };
}

interface FaqText {
  q: string;
  a: string;
}

/** The same questions the page lists, for search engines. */
export function implementationFaqJsonLd(locale: SeoLocale, items: FaqText[]): Record<string, unknown> {
  const url = pageUrl(locale, IMPLEMENTATION_PATH);
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${url}#faq`,
    url,
    inLanguage: locale === "pt" ? "pt-BR" : "en",
    isPartOf: { "@id": `${SITE_URL}/#website` },
    publisher: { "@id": `${SITE_URL}/#organization` },
    mainEntity: items.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };
}
