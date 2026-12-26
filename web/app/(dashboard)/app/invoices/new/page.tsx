"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Check, ChevronDown } from "lucide-react";
import posthog from "posthog-js";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { ServiceCodeCombobox } from "@/components/ui/service-code-combobox";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { apiErrorMessage, errorCodeKey, fieldIssues, mapIssues } from "@/lib/api-errors";
import { ApiError, companies as companiesApi, invoices as invoicesApi, schedules as schedulesApi, type CreateScheduleInput } from "@/lib/api";
import type { CreateInvoiceInput } from "@/lib/types";
import { firstRecurringDate, todayInSaoPaulo } from "@/lib/recurrence";
import type { ScheduleFrequency } from "@/lib/types";
import { isValidCnpj, isValidCpf, maskCurrency, maskDigits, maskState, cleanTaxId, maskTaxId, parseCurrency } from "@/lib/masks";
import type { Company, CustomerRegistryInfo, InvoiceCalculation, SavedCustomer } from "@/lib/types";
import { InvoiceCalculationPanel } from "@/components/dashboard/invoice-calculation-panel";
import { DEFAULT_SERVICE_CODE } from "@/lib/service-defaults";
import { invoiceToFormValues } from "@/lib/invoice-copy";
import { useSavedCustomer } from "@/components/invoices/use-saved-customer";
import { ServiceShortcuts, type ServiceFill } from "@/components/invoices/service-shortcuts";
import { CustomerPicker } from "@/components/invoices/customer-picker";
import { countryOptions } from "@/lib/countries";
import { FixCompanyDialog, type CompanyFix } from "@/components/invoices/fix-company-dialog";
import { clearInvoiceDraft, readInvoiceDraft, writeInvoiceDraft } from "@/lib/invoice-draft";
import { Select } from "@/components/ui/select";
import { ForeignTradeFields } from "@/components/dashboard/foreign-trade-fields";
import { blockedReason, LimitReachedAlert, type Blocked } from "@/components/workspaces/limit-reached-alert";
import { useSharedPlan } from "@/lib/shared-plan";
import { buildForeignTrade, emptyForeignTrade, foreignTradeErrors, type ForeignTradeForm } from "@/lib/foreign-trade";

const posthogConfigured = Boolean(
  process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN && process.env.NEXT_PUBLIC_POSTHOG_HOST,
);

const FORM_ID = "new-invoice-form";
/** Problems the user fixes on the company, not on this form. */
const FIX_ON_COMPANY = new Set(["simples_rate_required", "company_not_ready", "certificate_not_found", "certificate_invalid", "certificate_expired", "certificate_tax_id_mismatch"]);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="surface p-5 sm:p-6">
      <h2 className="mb-4 text-[18px] font-semibold leading-6 text-text">{title}</h2>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

/** One line of "Check the note": the label, what goes on the note and, under it, the details. */
function SummaryRow({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-border-soft py-2.5 text-[14px]">
      <dt className="flex-none text-text-3">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className="line-clamp-2 break-words font-medium text-text">{value}</span>
        {detail && <span className="block break-words text-[13px] text-text-3">{detail}</span>}
      </dd>
    </div>
  );
}

/** What a send that may or may not have arrived needs to be repeated exactly: same key, same body. */
interface Attempt {
  key: string;
  payload: string;
  send?: {
    input: CreateInvoiceInput;
    recurrence: CreateScheduleInput | null;
    nbs: [string, string, string];
    analytics: { fiscal_environment: string; has_customer: boolean; email_delivery_requested: boolean };
  };
}

// Kept per company and service code: the same code can take another NBS in another company.
const NBS_KEY = (companyId: string, serviceCode: string) => `corvo:nbs:${companyId}:${serviceCode}`;

/** The NBS last issued by this company with this service code, kept in this browser. */
function recalledNbs(companyId: string, serviceCode: string): string {
  if (!companyId) return "";
  try {
    const value = window.localStorage.getItem(NBS_KEY(companyId, serviceCode)) ?? "";
    return /^\d{9}$/.test(value) ? value : "";
  } catch { return ""; }
}

function rememberNbs(companyId: string, serviceCode: string, nbsCode: string): void {
  if (!companyId || !/^\d{6}$/.test(serviceCode) || !/^\d{9}$/.test(nbsCode)) return;
  try { window.localStorage.setItem(NBS_KEY(companyId, serviceCode), nbsCode); } catch { /* private mode */ }
}

export default function NewInvoicePage() {
  const t = useTranslations("Invoices");
  const tc = useTranslations("Common");
  const te = useTranslations("ApiErrors");
  const ti = useTranslations("InvoiceIssue");
  const billingEnabled = useBillingEnabled();
  const locale = useLocale();
  const router = useRouter();
  const { fiscalEnvironment } = useAuth();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shared = useSharedPlan();
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [fixOnCompany, setFixOnCompany] = useState(false);
  const [certError, setCertError] = useState(false);
  const [fixOpen, setFixOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    companyId: "",
    externalId: "",
    customerTaxId: "",
    customerName: "",
    customerEmail: "",
    city: "",
    state: "",
    serviceDescription: "",
    serviceCode: "",
    nbsCode: "",
    municipalityCode: "",
    competenceDate: new Date().toLocaleDateString("sv-SE"),
    amount: "",
    deduction: "",
    purchaseOrder: "",
    notes: "",
    // Customer abroad: replaces the CPF/CNPJ and the Brazilian address.
    abroad: "",
    foreignTaxId: "",
    noTaxIdReason: "",
    country: "",
    postalCode: "",
    foreignCity: "",
    region: "",
    street: "",
    number: "",
    district: "",
    complement: "",
    // Comércio exterior (service.foreignTrade): only sent when the customer is abroad.
    foreignTrade: emptyForeignTrade(),
  });
  const abroad = form.abroad === "yes";
  const countries = useMemo(() => countryOptions(locale), [locale]);

  // What the saved customer filled last. A field the person typed over is never replaced.
  const filledFromSaved = useRef<{ name: string; email: string } | null>(null);
  const filledFromRegistry = useRef<CustomerRegistryInfo | null>(null);
  const [registryName, setRegistryName] = useState<string | null>(null);
  const savedCustomer = useSavedCustomer(abroad ? "" : cleanTaxId(form.customerTaxId), (customer) => {
    const previous = filledFromSaved.current;
    const email = customer.email ?? "";
    filledFromSaved.current = { name: customer.name, email };
    setForm((f) => ({
      ...f,
      customerName: !f.customerName.trim() || f.customerName === previous?.name ? customer.name : f.customerName,
      customerEmail: !f.customerEmail.trim() || f.customerEmail === previous?.email ? email : f.customerEmail,
    }));
  }, (info) => {
    // New customer: name, city and UF from the public registry, never over what the person typed. No email.
    const previous = filledFromRegistry.current;
    filledFromRegistry.current = info;
    setRegistryName(info.name);
    setForm((f) => ({
      ...f,
      customerName: !f.customerName.trim() || f.customerName === previous?.name ? info.name : f.customerName,
      city: info.city && (!f.city.trim() || f.city === previous?.city) ? info.city : f.city,
      state: info.state && (!f.state || f.state === previous?.state) ? info.state : f.state,
    }));
  });
  const pickCustomer = (customer: SavedCustomer) => {
    filledFromSaved.current = { name: customer.name, email: customer.email ?? "" };
    const foreign = customer.foreign;
    // A saved customer abroad fills `customer.foreign` and switches the form to "abroad"; a Brazilian one switches it back.
    setForm((f) => foreign ? {
      ...f, abroad: "yes", customerTaxId: "", customerName: customer.name, customerEmail: customer.email ?? "",
      foreignTaxId: foreign.taxId ?? "", noTaxIdReason: foreign.noTaxIdReason ?? "", country: foreign.country, postalCode: foreign.postalCode,
      foreignCity: foreign.city, region: foreign.region, street: foreign.street, number: foreign.number, district: foreign.district, complement: foreign.complement ?? "",
    } : { ...f, abroad: "", customerTaxId: maskTaxId(customer.taxId ?? ""), customerName: customer.name, customerEmail: customer.email ?? "" });
    setFieldErrors({});
    setChosen(true);
  };

  const inFlight = useRef(false);
  const attempt = useRef<Attempt | null>(null);
  // A send whose answer was lost (no network, gateway) can be repeated; a conflict cannot.
  const [retryable, setRetryable] = useState(false);
  // Field problems show after the first try to issue, and go away as each one is fixed.
  const [attempted, setAttempted] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  // The customer came from the search or from the note being repeated: shown as a block.
  const [chosen, setChosen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [sendEmail, setSendEmail] = useState(true);
  const [repeat, setRepeat] = useState(false);
  const [frequency, setFrequency] = useState<ScheduleFrequency>("MONTHLY");
  const [endsOn, setEndsOn] = useState("");
  const [calculating, setCalculating] = useState(false);
  const [calc, setCalc] = useState<{ key: string; result: InvoiceCalculation } | null>(null);
  const [calcError, setCalcError] = useState<string | null>(null);
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [nbsEdited, setNbsEdited] = useState(false);
  const copyApplied = useRef(false);
  // Address fields of a copied invoice that the form does not show; sent again only while the customer stays the same.
  const [copiedAddress, setCopiedAddress] = useState<{ taxId: string; fields: Record<string, string> } | null>(null);

  useEffect(() => {
    let cancelled = false;
    companiesApi
      .list({ limit: 100 })
      .then((data) => {
        if (cancelled) return;
        const list = data.items;
        setCompanies(list);
        setNextCursor(data.hasMore ? data.nextCursor : null);
        // Coming back to the form (e.g. after leaving to fix something) restores what was typed; a copy (?from=) starts fresh.
        const draft = new URLSearchParams(window.location.search).get("from") ? null : readInvoiceDraft(list.map((item) => item.id));
        if (draft) {
          setForm((prev) => ({ ...prev, ...(draft.form as Partial<typeof prev>), companyId: draft.companyId }));
          setSendEmail(draft.sendEmail);
        } else setForm((prev) => ({ ...prev, companyId: list[0]?.id ?? "", serviceCode: "", municipalityCode: "" }));
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(apiErrorMessage(err, te.has, te, t("fields.companiesFailed")));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [t, fiscalEnvironment]);

  // Keeps the draft while the person works, so leaving and coming back loses nothing.
  useEffect(() => {
    if (!loading && form.companyId) writeInvoiceDraft(form.companyId, form, sendEmail);
  }, [loading, form, sendEmail]);

  // `?from=<invoiceId>` pre-fills the form with an existing invoice; applied once, after the companies are known.
  useEffect(() => {
    if (loading || copyApplied.current) return;
    const from = new URLSearchParams(window.location.search).get("from");
    copyApplied.current = true;
    if (!from) return;
    invoicesApi.get(from)
      .then((invoice) => {
        const { sendEmail: email, companyId, nationalAddress, ...values } = invoiceToFormValues(invoice, new Date().toLocaleDateString("sv-SE"));
        setForm((prev) => ({ ...prev, ...values, companyId: companies.some((item) => item.id === companyId) ? companyId : prev.companyId }));
        setSendEmail(email);
        setChosen(Boolean(values.customerName));
        setCopiedAddress(nationalAddress ? { taxId: values.customerTaxId, fields: nationalAddress } : null);
        setCopiedFrom(invoice.customerName || t("anonymousCustomer"));
      })
      .catch(() => setCopyFailed(true));
  }, [loading, companies, t]);

  async function loadMoreCompanies() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await companiesApi.list({ limit: 100, cursor: nextCursor });
      setCompanies((previous) => [...previous, ...page.items]);
      setNextCursor(page.hasMore ? page.nextCursor : null);
    } catch { setError(t("fields.companiesFailed")); }
    finally { setLoadingMore(false); }
  }

  function buildInput(amount: number, externalId: string) {
    const keptAddress = copiedAddress && copiedAddress.taxId === form.customerTaxId ? copiedAddress.fields : undefined;
    return {
      companyTaxId: company?.taxId ?? "",
      externalId,
      // No customer data at all issues an anonymous-consumer invoice (no tomador).
      customer: abroad ? {
        name: form.customerName.trim() || undefined,
        email: form.customerEmail || undefined,
        foreign: {
          ...(form.noTaxIdReason ? { noTaxIdReason: form.noTaxIdReason as "exempt" | "not_required" } : { taxId: form.foreignTaxId.trim() }),
          country: form.country,
          postalCode: form.postalCode.trim(),
          city: form.foreignCity.trim(),
          region: form.region.trim(),
          street: form.street.trim(),
          number: form.number.trim(),
          district: form.district.trim(),
          ...(form.complement.trim() ? { complement: form.complement.trim() } : {}),
        },
      } : hasCustomer ? {
        taxId: cleanTaxId(form.customerTaxId),
        name: form.customerName.trim() || undefined,
        email: form.customerEmail || undefined,
        address: form.city || form.state || keptAddress ? { ...keptAddress, city: form.city || undefined, state: form.state.toUpperCase() || undefined } : undefined,
      } : undefined,
      service: {
        description: form.serviceDescription.trim() || undefined,
        code: form.serviceCode || undefined,
        municipalityCode: form.municipalityCode || undefined,
        ...(/^\d{9}$/.test(nbsCode) ? { fiscal: { nbsCode } } : {}),
        ...(abroad ? { foreignTrade: buildForeignTrade(form.foreignTrade) } : {}),
      },
      amount,
      // Declared by the issuer; empty or zero sends nothing.
      deduction: hasDeduction ? deductionNumber : undefined,
      // Printed on the invoice; neither changes any tax. Empty sends nothing.
      purchaseOrder: form.purchaseOrder.trim() || undefined,
      notes: form.notes.trim() || undefined,
      competenceDate: form.competenceDate,
      email: sendEmail,
    };
  }

  const firstRepeatOn = firstRecurringDate(frequency, todayInSaoPaulo());

  /** The same note as a recurrence body: starts one period from today, the company by id. */
  function recurrenceInput(input: ReturnType<typeof buildInput>): CreateScheduleInput {
    return {
      companyId: form.companyId,
      amount: input.amount,
      competenceDate: firstRepeatOn,
      ...(input.customer ? { customer: input.customer } : {}),
      service: { ...(input.service.description ? { description: input.service.description } : {}), ...(input.service.code ? { code: input.service.code } : {}), ...(input.service.municipalityCode ? { municipalityCode: input.service.municipalityCode } : {}) },
      ...(input.deduction ? { deduction: input.deduction } : {}),
      ...(input.purchaseOrder ? { purchaseOrder: input.purchaseOrder } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      options: { type: "RECURRING", recurrence: { frequency, ...(endsOn ? { endsOn } : {}) }, ...(sendEmail ? { email: { send: true } } : {}) },
    };
  }

  async function calculate() {
    if (calculating || !canSubmit) return;
    setCalculating(true);
    setCalcError(null);
    const key = JSON.stringify([form, sendEmail, fiscalEnvironment]);
    try {
      const result = await invoicesApi.calculate(buildInput(parseCurrency(form.amount), form.externalId || "dashboard-calculate"));
      if (posthogConfigured) {
        posthog.capture("invoice_calculated", {
          fiscal_environment: fiscalEnvironment,
          has_customer: hasCustomer,
          email_delivery_requested: sendEmail,
        });
      }
      setCalc({ key, result });
    } catch (err: unknown) {
      setCalc(null);
      setCalcError(err instanceof ApiError && err.status === 503 ? t("calculate.unavailable") : apiErrorMessage(err, te.has, te, t("calculate.failed")));
    } finally { setCalculating(false); }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inFlight.current || uncertain || loading) return;
    if (!canSubmit || !company) {
      setAttempted(true);
      setFocusTick((tick) => tick + 1);
      return;
    }
    // The form is `noValidate` so the message stays next to the field; the browser's own constraints still block.
    const invalid = nativeProblems(e.currentTarget);
    if (Object.keys(invalid).length > 0) {
      setFieldErrors(invalid);
      setError(invalid.form ?? null);
      setFocusTick((tick) => tick + 1);
      return;
    }
    const formSnapshot = JSON.stringify([form, sendEmail]);
    if (attempt.current && attempt.current.payload !== formSnapshot) attempt.current = null;
    const key = attempt.current?.key ?? crypto.randomUUID();
    const input = buildInput(parseCurrency(form.amount), form.externalId || `dashboard-${key}`);
    const next: Attempt = {
      key,
      payload: formSnapshot,
      send: {
        input,
        recurrence: repeat ? recurrenceInput(input) : null,
        nbs: [form.companyId, serviceCode, nbsCode],
        analytics: { fiscal_environment: fiscalEnvironment, has_customer: hasCustomer, email_delivery_requested: sendEmail },
      },
    };
    attempt.current = next;
    await send(next);
  }

  /** Sends one attempt. "Try again" calls this with the same attempt, so the note cannot be issued twice. */
  async function send({ key, send: request }: Attempt) {
    if (inFlight.current || !request) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    setBlocked(null);
    setFieldErrors({});
    try {
      const created = await invoicesApi.create(request.input, key);
      if (request.recurrence) {
        // The first note is already issued; the recurrence takes over from the next period. Same key
        // on a retry: the note is not issued twice and the schedule is not created twice.
        try { await schedulesApi.create(request.recurrence, `${key}:recurrence`); }
        catch (cause) {
          const reason = apiErrorMessage(cause, te.has, te, "");
          setError(reason ? t("repeat.createdButFailedWith", { reason }) : t("repeat.createdButFailed"));
          setFocusTick((tick) => tick + 1);
          return;
        }
      }
      if (posthogConfigured) {
        posthog.capture("invoice_created", request.analytics);
      }
      clearInvoiceDraft();
      rememberNbs(...request.nbs);
      router.push(`/app/invoices/${created.id}`);
    } catch (err: unknown) {
      if (err instanceof ApiError && [0, 409, 502, 503].includes(err.status)) {
        setUncertain(true);
        setRetryable(err.status !== 409);
      }
      const { _form, ...perField } = mapIssues(err, { "customer.taxId": "customerTaxId", "customer.name": "customerName", "customer.email": "customerEmail", "customer.address": "city", "customer.address.city": "city", "customer.address.state": "state", "customer.foreign": "foreignTaxId", "customer.foreign.taxId": "foreignTaxId", "customer.foreign.noTaxIdReason": "foreignTaxId", "customer.foreign.country": "country", "customer.foreign.postalCode": "postalCode", "customer.foreign.city": "foreignCity", "customer.foreign.region": "region", "customer.foreign.street": "street", "customer.foreign.number": "number", "customer.foreign.district": "district", "customer.foreign.complement": "complement", ...Object.fromEntries(Object.keys(emptyForeignTrade()).map((key) => [`service.foreignTrade.${key}`, `ft.${key}`])), "service.code": "serviceCode", "service.fiscal.nbsCode": "nbsCode", "service.municipalityCode": "municipalityCode", "service.description": "serviceDescription", amount: "amount", deduction: "deduction", purchaseOrder: "purchaseOrder", notes: "notes", competenceDate: "competenceDate", companyId: "companyId", companyTaxId: "companyId", "company.municipalityCode": "companyId" }, (code) => (te.has(code) ? te(code) : te("invalid")));
      setFieldErrors(perField);
      const errorCodes = [...fieldIssues(err).map((issue) => errorCodeKey(issue.code)), ...(err instanceof ApiError && err.code ? [errorCodeKey(err.code)] : [])];
      setFixOnCompany(errorCodes.some((code) => FIX_ON_COMPANY.has(code)));
      setCertError(errorCodes.some((code) => code.startsWith("certificate_")));
      setFocusTick((tick) => tick + 1);
      const reason = blockedReason(err, shared);
      setBlocked(reason);
      // The alert above the form says it all.
      setError(reason ? null : _form ?? (Object.keys(perField).length > 0 ? t("fields.fixFields") : apiErrorMessage(err, te.has, te, t("fields.createFailed"))));
    } finally { inFlight.current = false; setSubmitting(false); }
  }

  /** What the browser itself refuses (a partial NBS, an e-mail it does not accept, a date out of range). */
  function nativeProblems(element: HTMLFormElement): Record<string, string> {
    const found: Record<string, string> = {};
    for (const control of element.querySelectorAll<HTMLInputElement>("input, select, textarea")) {
      if (!control.willValidate || control.validity.valid) continue;
      const name = control.dataset.field ?? "form";
      found[name] = ti.has(`errors.${name}`) ? ti(`errors.${name}`) : ti("errors.generic");
    }
    return found;
  }

  const set = (key: keyof typeof form, mask?: (value: string) => string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    { setForm((f) => ({ ...f, [key]: mask ? mask(e.target.value) : e.target.value })); setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: "" } : prev)); };

  const updateForeignTrade = (patch: Partial<ForeignTradeForm>) => {
    setForm((f) => ({ ...f, foreignTrade: { ...f.foreignTrade, ...patch } }));
    setFieldErrors((prev) => ({ ...prev, ...Object.fromEntries(Object.keys(patch).map((key) => [`ft.${key}`, ""])) }));
  };
  const foreignTradeApiErrors = Object.fromEntries(Object.keys(emptyForeignTrade()).map((key) => [key, fieldErrors[`ft.${key}`]]).filter(([, message]) => message)) as Partial<Record<keyof ForeignTradeForm, string>>;

  const company = companies.find((c) => c.id === form.companyId && c.environment === fiscalEnvironment);
  const serviceCode = form.serviceCode || company?.defaultServiceCode || DEFAULT_SERVICE_CODE;
  // The NBS last issued by this company with this service code fills itself in (as the NFS-e Mobile app
  // does) until the person edits the field; changing the company or the code recalls it again. Read only
  // after loading, so the server render and the first client render match.
  const nbsCode = nbsEdited || form.nbsCode ? form.nbsCode : loading ? "" : recalledNbs(form.companyId, serviceCode);
  const municipalityCode = form.municipalityCode || company?.municipalityCode || "";
  const amountNumber = parseCurrency(form.amount);
  const hasAmount = form.amount !== "" && amountNumber > 0;
  const deductionNumber = parseCurrency(form.deduction);
  const hasDeduction = form.deduction !== "" && deductionNumber > 0;
  // The deduction is taken from the ISS base, so it has to leave something to tax.
  const deductionInvalid = hasDeduction && hasAmount && deductionNumber >= amountNumber;
  const money = useMemo(() => new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { style: "currency", currency: "BRL" }), [locale]);
  const competence = form.competenceDate
    ? new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { dateStyle: "medium" }).format(new Date(`${form.competenceDate}T12:00:00`))
    : "";
  const isLive = fiscalEnvironment === "live";

  // Required fields, validated as the user types. The submit button stays
  // disabled until this list is empty; the summary tells what is missing.
  const today = new Date().toLocaleDateString("sv-SE");
  const taxDigits = cleanTaxId(form.customerTaxId);
  const hasCustomer = abroad || Boolean(taxDigits || form.customerName.trim() || form.customerEmail.trim() || form.city.trim() || form.state || sendEmail);
  // Same rules as always; each problem now belongs to the field that solves it.
  const problems: Record<string, string> = {};
  const need = (key: string) => { problems[key] = ti(`errors.${key}`); };
  const companyBlocked = !company || company.status === "blocked" || (isLive && company.status !== "ready") || !/^\d{7}$/.test(company.municipalityCode ?? "");
  if (companyBlocked) need("company");
  // A customer needs a valid CPF/CNPJ; with no customer data the invoice has no tomador.
  if (abroad) {
    // A customer abroad needs its name, its tax id (or the reason it has none) and the whole address.
    if (!form.customerName.trim()) need("customerName");
    if (!form.noTaxIdReason && !form.foreignTaxId.trim()) need("foreignTaxId");
    if (!form.country) need("country");
    if (Object.keys(foreignTradeErrors(form.foreignTrade)).length > 0) need("foreignTrade");
    for (const key of ["postalCode", "foreignCity", "region", "street", "number", "district"] as const) if (!form[key].trim()) need(key);
  } else if (hasCustomer && !(taxDigits.length === 11 ? isValidCpf(taxDigits) : taxDigits.length === 14 && isValidCnpj(taxDigits))) need("customerTaxId");
  if (!/^\d{6}$/.test(serviceCode)) need("serviceCode");
  if (!/^\d{7}$/.test(municipalityCode)) need("municipalityCode");
  if (!form.competenceDate || form.competenceDate > today) need("competenceDate");
  if (!hasAmount) need("amount");
  if (deductionInvalid) problems.deduction = t("fields.invalidDeduction");
  if ((sendEmail || form.customerEmail) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.customerEmail.trim())) need("customerEmail");
  if (!abroad && Boolean(form.city.trim()) !== Boolean(form.state)) need(form.city.trim() ? "state" : "city");
  const canSubmit = Object.keys(problems).length === 0 && !uncertain;
  const errorFor = (key: string): string | undefined => fieldErrors[key] || (attempted ? problems[key] : undefined);
  /** What the person can fix right here, without leaving the form. */
  const fixes: CompanyFix[] = company ? [...(company.setupGaps?.includes("certificate") || certError ? ["certificate" as const] : []), ...(!/^\d{7}$/.test(company.municipalityCode ?? "") ? ["municipality_code" as const] : [])] : [];

  // "More options" holds what most invoices do not need. It opens by itself when something in it is filled,
  // wrong, or required (a company without a municipality); the person can still close it.
  // A company without a default service code picks it in the service card instead.
  const codeInCard = Boolean(company && !company.defaultServiceCode);
  const MORE_ERROR_KEYS = ["nbsCode", "municipalityCode", "deduction", "purchaseOrder", "notes", "city", "state", "externalId", "endsOn", ...(codeInCard ? [] : ["serviceCode"])];
  const moreFilled = [form.externalId, form.purchaseOrder, form.notes, form.deduction, codeInCard ? "" : form.serviceCode, nbsCode, form.municipalityCode, form.city, form.state].filter((value) => value.trim()).length + (repeat ? 1 : 0) + (abroad ? 1 : 0);
  const needsMore = moreFilled > 0 || MORE_ERROR_KEYS.some((key) => fieldErrors[key]) || Boolean(company && !company.municipalityCode);
  const [moreState, setMoreState] = useState<"auto" | "open" | "closed">("auto");
  const moreOpen = moreState === "open" || (moreState === "auto" && needsMore);

  // After a try to issue, the focus goes to the first problem (opening the section that holds it).
  useEffect(() => {
    if (!focusTick) return;
    const target = root.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]') ?? root.current?.querySelector<HTMLElement>("[data-form-alert]");
    if (!target) return;
    const details = target.closest("details");
    if (details) details.open = true;
    target.focus();
    target.scrollIntoView?.({ block: "center" });
  }, [focusTick]);

  // A field the company makes mandatory inside "More options" takes the focus.
  const companyWithoutCity = company && !company.municipalityCode ? company.id : null;
  useEffect(() => {
    if (companyWithoutCity) root.current?.querySelector<HTMLElement>('[data-field="municipalityCode"]')?.focus();
  }, [companyWithoutCity]);

  const showCustomerBlock = chosen && Boolean(form.customerName.trim()) && !errorFor("customerName") && !errorFor("customerTaxId") && (abroad || !problems.customerTaxId);
  const changeCustomer = () => {
    setChosen(false);
    filledFromSaved.current = null;
    filledFromRegistry.current = null;
    setRegistryName(null);
    setForm((f) => ({ ...f, customerTaxId: "", customerName: "", customerEmail: "", city: "", state: "", abroad: "", foreignTaxId: "", noTaxIdReason: "", country: "", postalCode: "", foreignCity: "", region: "", street: "", number: "", district: "", complement: "" }));
    setFieldErrors({});
  };

  const companyName = company ? company.tradeName || company.legalName : "";
  const showCompanyField = switching || (!loading && !company) || Boolean(fieldErrors.companyId);
  const customerLine = showCustomerBlock || form.customerName.trim() ? form.customerName : hasCustomer ? ti("summary.noName") : t("summary.noCustomer");
  const documentLine = abroad ? form.foreignTaxId || (form.noTaxIdReason ? t(`foreign.reason.${form.noTaxIdReason}`) : "") : form.customerTaxId;
  const value = money.format(hasAmount ? amountNumber : 0);
  const submitLabel = submitting ? t("submitting") : repeat ? ti("submitRepeat") : ti("submit");

  const codeField = (
    <Field label={t("fields.serviceCode")} error={errorFor("serviceCode")} optionalLabel={t("fields.optional")} hint={company?.defaultServiceCode ? t("hints.serviceCodeDefault", { code: company.defaultServiceCode }) : t("hints.serviceCodeFallback", { code: DEFAULT_SERVICE_CODE })}>
      {(c) => <ServiceCodeCombobox id={c.id} aria-describedby={c["aria-describedby"]} aria-invalid={c["aria-invalid"]} value={form.serviceCode} onChange={(code) => { setForm((f) => ({ ...f, serviceCode: code, nbsCode: "" })); setNbsEdited(false); setFieldErrors((previous) => ({ ...previous, serviceCode: "" })); }} placeholder={company?.defaultServiceCode ?? DEFAULT_SERVICE_CODE} />}
    </Field>
  );

  return (
    <div ref={root} className="note-ui flex flex-col gap-6 pb-24 lg:pb-0">
      <header className="flex flex-col gap-1">
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] text-text sm:text-[30px]">{ti("title")}</h1>
        {loading && <p className="text-[15px] text-text-3">{t("fields.loadingCompanies")}</p>}
        {company && (
          <p className="flex flex-wrap items-center gap-x-3 text-[15px] text-text-3">
            <span>{ti("issuingAs", { name: companyName })}</span>
            {(companies.length > 1 || nextCursor) && <button type="button" aria-expanded={showCompanyField} onClick={() => setSwitching((open) => !open)} className="note-link">{ti("changeCompany")}</button>}
          </p>
        )}
      </header>
      {copiedFrom && <p role="status" className="banner banner-accent">{t("copyBanner", { name: copiedFrom })}</p>}
      {copyFailed && <p role="alert" className="banner banner-warn">{t("copyFailed")}</p>}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <form id={FORM_ID} noValidate onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-5" aria-busy={submitting}>
          {blocked && <LimitReachedAlert reason={blocked} />}
          {showCompanyField && (
            <div className="flex flex-col gap-3">
              <Field label={t("fields.company")} error={fieldErrors.companyId || undefined}>
                {(c) => (
                  <Select {...c} value={form.companyId} onChange={(event) => { setForm((previous) => ({ ...previous, companyId: event.target.value, serviceCode: "", municipalityCode: "", nbsCode: "" })); setNbsEdited(false); setFieldErrors({}); setSwitching(false); }} disabled={loading} required>
                    {!loading && companies.length === 0 && <option value="">{t("fields.noCompanies")}</option>}
                    {companies.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.tradeName || item.legalName}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {nextCursor && <Button variant="ghost" onClick={loadMoreCompanies} loading={loadingMore}>{t("fields.loadMoreCompanies")}</Button>}
            </div>
          )}
          {company && companyBlocked && <p tabIndex={-1} data-invalid={attempted ? "true" : undefined} className="banner banner-warn block">{t("fields.companyNotReady")} <Link href={`/app/companies/${company.id}`} className="underline">{t("fields.configureCompany")}</Link>{fixes.length > 0 && <> <Button variant="ghost" onClick={() => setFixOpen(true)}>{t("fix.fixHere")}</Button></>}</p>}
          {!loading && !company && attempted && <p tabIndex={-1} data-invalid="true" className="banner banner-warn">{ti("errors.company")}</p>}
          {company && fixOpen && <FixCompanyDialog company={company} fixes={fixes} open={fixOpen} onClose={() => setFixOpen(false)} onFixed={(updated) => { setCompanies((previous) => previous.map((item) => (item.id === updated.id ? updated : item))); setCertError(false); setError(null); setFixOnCompany(false); setFixOpen(false); }} />}

          <Section title={ti("who")}>
            {showCustomerBlock ? (
              <div data-testid="chosen-customer" className="flex items-center justify-between gap-3 rounded-[12px] border note-ok p-4">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-text">{form.customerName}</p>
                  {documentLine && <p className="text-[14px] text-text-2">{documentLine}</p>}
                </div>
                <button type="button" onClick={changeCustomer} className="note-link flex-none">{ti("change")}</button>
              </div>
            ) : (
              <>
                <Field label={ti("search")}>
                  {(c) => <CustomerPicker id={c.id} onPick={pickCustomer} />}
                </Field>
                <div className={abroad ? "flex flex-col gap-4" : "grid gap-4 sm:grid-cols-2"}>
                  {!abroad && (
                    <Field label={t("fields.taxId")} error={errorFor("customerTaxId")}>
                      {(c) => (
                        <input {...c} type="text" inputMode="text" autoCapitalize="characters" className="field tabular-nums" placeholder={t("placeholders.taxId")} value={form.customerTaxId} onChange={set("customerTaxId", maskTaxId)} maxLength={18} autoComplete="off" required={hasCustomer} />
                      )}
                    </Field>
                  )}
                  <Field label={t("fields.name")} error={errorFor("customerName")} hint={savedCustomer && form.customerName === savedCustomer.name ? t("hints.savedCustomer") : !savedCustomer && registryName !== null && form.customerName === registryName && cleanTaxId(form.customerTaxId).length === 14 ? t("hints.registryCustomer") : undefined}>
                    {(c) => (
                      <input {...c} type="text" placeholder={t("placeholders.name")} value={form.customerName} onChange={set("customerName")} autoComplete="organization" required={abroad} />
                    )}
                  </Field>
                </div>
              </>
            )}
            {abroad && <p className="text-[14px] text-text-3">{ti("abroadInMore")}</p>}
            <div className="flex flex-col gap-2.5">
              <Field label={ti("email")} error={errorFor("customerEmail")} hint={ti("emailHint")}>
                {(c) => (
                  <input {...c} type="email" data-field="customerEmail" inputMode="email" placeholder={t("placeholders.email")} value={form.customerEmail} onChange={set("customerEmail")} autoComplete="email" spellCheck={false} />
                )}
              </Field>
              <label className="choice items-start">
                <input type="checkbox" checked={sendEmail} onChange={(event) => { setSendEmail(event.target.checked); setFieldErrors((prev) => (prev.customerEmail ? { ...prev, customerEmail: "" } : prev)); }} className="mt-0.5 h-5 w-5 flex-none accent-[var(--accent)]" />
                <span className="min-w-0">
                  <span className="block text-[15px] text-text">{ti("sendEmail")}</span>
                  {!isLive && <span className="block text-[13px] text-text-3">{t("sendEmail.hintTest")}</span>}
                </span>
              </label>
            </div>
          </Section>

          <Section title={ti("what")}>
            <ServiceShortcuts
              companyId={form.companyId}
              savedCustomerTaxId={savedCustomer ? cleanTaxId(form.customerTaxId) : null}
              current={{ description: form.serviceDescription, serviceCode, municipalityCode: form.municipalityCode, amountCents: hasAmount ? Math.round(amountNumber * 100) : 0 }}
              onApply={(fill: ServiceFill) => { setForm((f) => ({ ...f, ...fill })); setFieldErrors((previous) => ({ ...previous, serviceDescription: "", serviceCode: "", municipalityCode: "", amount: "" })); }}
            />
            {codeInCard && codeField}
            <Field label={ti("description")} error={errorFor("serviceDescription")} hint={t("hints.description")}>
              {(c) => (
                <textarea {...c} className="field resize-y" rows={3} placeholder={t("placeholders.description")} value={form.serviceDescription} onChange={set("serviceDescription")} />
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={ti("amount")} error={errorFor("amount")}>
                {(c) => (
                  <div className="relative">
                    <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[16px] text-text-3">R$</span>
                    <input {...c} type="text" inputMode="numeric" className="field pl-11 tabular-nums" placeholder="0,00" value={form.amount} onChange={set("amount", maskCurrency)} autoComplete="off" required />
                  </div>
                )}
              </Field>
              <Field label={ti("date")} error={errorFor("competenceDate")}>
                {(c) => <input {...c} type="date" data-field="competenceDate" max={today} value={form.competenceDate} onChange={set("competenceDate")} required />}
              </Field>
            </div>
          </Section>

          <details open={moreOpen} onToggle={(event) => setMoreState(event.currentTarget.open ? "open" : "closed")} className="surface group">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3 sm:px-6 [&::-webkit-details-marker]:hidden">
              <span className="text-[18px] font-semibold text-text">{t("more.title")}</span>
              <span className="flex min-w-0 items-center gap-2 text-right text-[13px] text-text-3">
                {moreFilled > 0 ? t("more.filled", { count: moreFilled }) : ti("moreHint")}
                <ChevronDown size={18} aria-hidden className="flex-none transition-transform group-open:rotate-180" />
              </span>
            </summary>
            <div className="flex flex-col gap-4 px-5 pb-5 sm:px-6 sm:pb-6">
              <div role="radiogroup" aria-label={t("foreign.groupLabel")} className="inline-flex self-start rounded-[12px] border note-outline p-0.5">
                {([["", t("foreign.brazil")], ["yes", t("foreign.abroad")]] as const).map(([option, label]) => (
                  <label key={option} className={`flex min-h-11 cursor-pointer items-center rounded-[10px] px-4 text-[15px] transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--accent)] ${form.abroad === option ? "bg-active text-text" : "text-text-3 hover:text-text-2"}`}>
                    <input type="radio" name="customer-origin" value={option} checked={form.abroad === option} onChange={() => { setForm((f) => ({ ...f, abroad: option })); setFieldErrors({}); setChosen(false); setMoreState("open"); }} className="sr-only" />
                    {label}
                  </label>
                ))}
              </div>
            {abroad && (
              <>
                  <Field label={t("foreign.country")} error={errorFor("country")} required>
                    {(c) => (
                      <Select {...c} value={form.country} onChange={set("country")} required>
                        <option value="">{t("foreign.countryPlaceholder")}</option>
                        {countries.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}
                      </Select>
                    )}
                  </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-2.5">
                  <Field label={t("foreign.taxId")} error={errorFor("foreignTaxId")} required={!form.noTaxIdReason} hint={t("foreign.taxIdHint")}>
                    {(c) => <input {...c} type="text" className="field font-mono" maxLength={40} value={form.foreignTaxId} onChange={set("foreignTaxId")} disabled={Boolean(form.noTaxIdReason)} autoComplete="off" required={!form.noTaxIdReason} />}
                  </Field>
                    <label className="choice items-center">
                      <input type="checkbox" checked={Boolean(form.noTaxIdReason)} onChange={(event) => setForm((f) => ({ ...f, noTaxIdReason: event.target.checked ? "exempt" : "", foreignTaxId: event.target.checked ? "" : f.foreignTaxId }))} className="h-4 w-4 flex-none accent-[var(--accent)]" />
                      <span className="text-[13.5px] text-text-2">{t("foreign.noTaxIdToggle")}</span>
                    </label>
                  </div>
                  {form.noTaxIdReason && (
                    <Field label={t("foreign.reasonLabel")}>
                      {(c) => (
                        <Select {...c} value={form.noTaxIdReason} onChange={set("noTaxIdReason")}>
                          <option value="exempt">{t("foreign.reason.exempt")}</option>
                          <option value="not_required">{t("foreign.reason.not_required")}</option>
                        </Select>
                      )}
                    </Field>
                  )}
                </div>
                <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
                  <Field label={t("foreign.street")} error={errorFor("street")} required>
                    {(c) => <input {...c} type="text" maxLength={255} value={form.street} onChange={set("street")} autoComplete="address-line1" required />}
                  </Field>
                    <Field label={t("foreign.number")} error={errorFor("number")} required>
                      {(c) => <input {...c} type="text" maxLength={60} value={form.number} onChange={set("number")} autoComplete="off" required />}
                    </Field>
                    <Field label={t("foreign.complement")} error={errorFor("complement")} optionalLabel={t("fields.optional")}>
                      {(c) => <input {...c} type="text" maxLength={156} value={form.complement} onChange={set("complement")} autoComplete="address-line2" />}
                    </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("foreign.district")} error={errorFor("district")} required>
                    {(c) => <input {...c} type="text" maxLength={60} value={form.district} onChange={set("district")} autoComplete="off" required />}
                  </Field>
                  <Field label={t("foreign.city")} error={errorFor("foreignCity")} required>
                    {(c) => <input {...c} type="text" maxLength={60} value={form.foreignCity} onChange={set("foreignCity")} autoComplete="address-level2" required />}
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("foreign.region")} error={errorFor("region")} required>
                    {(c) => <input {...c} type="text" maxLength={60} value={form.region} onChange={set("region")} autoComplete="address-level1" required />}
                  </Field>
                  <Field label={t("foreign.postalCode")} error={errorFor("postalCode")} required>
                    {(c) => <input {...c} type="text" className="field font-mono" maxLength={11} value={form.postalCode} onChange={set("postalCode")} autoComplete="postal-code" required />}
                  </Field>
                </div>
                <ForeignTradeFields value={form.foreignTrade} onChange={updateForeignTrade} apiErrors={foreignTradeApiErrors} showRequired={attempted} />
                <p className="banner banner-accent text-[13px]">{t("foreign.notExport")}</p>
              </>
            )}
              {!codeInCard && codeField}
              <Field label={t("fields.nbsCode")} error={errorFor("nbsCode")} optionalLabel={t("fields.optional")} hint={t("hints.nbsCode")}>
                {(c) => <input {...c} type="text" inputMode="numeric" className="field font-mono tabular-nums" data-field="nbsCode" placeholder="122051900" value={nbsCode} onChange={(e) => { setNbsEdited(true); set("nbsCode", maskDigits(9))(e); }} pattern="[0-9]{9}" maxLength={9} autoComplete="off" />}
              </Field>
              <Field label={t("fields.municipalityCode")} error={errorFor("municipalityCode")} required={!company?.municipalityCode} optionalLabel={company?.municipalityCode ? t("fields.optional") : undefined} hint={company?.municipalityCode ? t("hints.municipalityDefault", { code: company.municipalityCode }) : t("hints.municipalityCode")}>
                {(c) => <input {...c} type="text" inputMode="numeric" className="field font-mono tabular-nums" data-field="municipalityCode" placeholder={company?.municipalityCode ?? t("placeholders.municipalityCode")} value={form.municipalityCode} onChange={set("municipalityCode", maskDigits(7))} pattern="[0-9]{7}" maxLength={7} autoComplete="off" required={!company?.municipalityCode} />}
              </Field>
                <Field label={t("fields.deduction")} error={errorFor("deduction") || (deductionInvalid ? t("fields.invalidDeduction") : undefined)} optionalLabel={t("fields.optional")} hint={t("hints.deduction")}>
                  {(c) => (
                    <div className="relative">
                      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono text-[13px] text-text-4">R$</span>
                      <input {...c} type="text" inputMode="numeric" className="field pl-10 text-right font-mono tabular-nums" placeholder="0,00" value={form.deduction} onChange={set("deduction", maskCurrency)} autoComplete="off" />
                    </div>
                  )}
                </Field>
            <Field label={t("fields.purchaseOrder")} error={errorFor("purchaseOrder")} optionalLabel={t("fields.optional")} hint={t("hints.purchaseOrder")}>
              {(c) => (
                <input {...c} type="text" maxLength={60} placeholder={t("placeholders.purchaseOrder")} value={form.purchaseOrder} onChange={set("purchaseOrder")} autoComplete="off" />
              )}
            </Field>
            <Field label={t("fields.notes")} error={errorFor("notes")} optionalLabel={t("fields.optional")} hint={t("hints.notes")}>
              {(c) => (
                <textarea {...c} className="field resize-y" rows={2} maxLength={2000} placeholder={t("placeholders.notes")} value={form.notes} onChange={set("notes")} />
              )}
            </Field>
              <Field label={t("fields.reference")} optionalLabel={t("fields.optional")} hint={t("hints.reference")}>
                {(c) => (
                  <input {...c} type="text" placeholder={t("placeholders.reference")} value={form.externalId} onChange={set("externalId")} autoComplete="off" spellCheck={false} />
                )}
              </Field>
              {!abroad && (
                <div className="grid grid-cols-[1fr_96px] gap-4">
              <Field label={t("fields.city")} error={errorFor("city")} optionalLabel={t("fields.optional")}>
                {(c) => (
                  <input {...c} type="text" placeholder={t("placeholders.city")} value={form.city} onChange={set("city")} autoComplete="address-level2" />
                )}
              </Field>
              <Field label={t("fields.state")} error={errorFor("state")} optionalLabel={t("fields.optional")}>
                {(c) => (
                  <input {...c} type="text" className="field font-mono uppercase" maxLength={2} placeholder={t("placeholders.state")} value={form.state} onChange={set("state", maskState)} autoComplete="address-level1" />
                )}
              </Field>
                </div>
              )}
                <label className="choice items-start">
                  <input type="checkbox" checked={repeat} onChange={(event) => setRepeat(event.target.checked)} className="mt-0.5 h-4 w-4 flex-none accent-[var(--accent)]" />
                  <span className="min-w-0">
                    <span className="block text-[14px] text-text">{t("repeat.label")}</span>
                    <span className="block text-[12.5px] text-text-4">{t("repeat.hint")}</span>
                  </span>
                </label>
              {repeat && (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t("repeat.frequency")}>
                      {(c) => (
                        <Select {...c} value={frequency} onChange={(event) => setFrequency(event.target.value as ScheduleFrequency)}>
                          {(["WEEKLY", "BIWEEKLY", "MONTHLY"] as const).map((value) => <option key={value} value={value}>{t(`repeat.${value}`)}</option>)}
                        </Select>
                      )}
                    </Field>
                    <Field label={t("repeat.endsOn")} error={errorFor("endsOn")} optionalLabel={t("fields.optional")} hint={t("repeat.next", { date: firstRepeatOn.split("-").reverse().join("/") })}>
                      {(c) => <input {...c} type="date" data-field="endsOn" min={firstRepeatOn} value={endsOn} onChange={(event) => { setEndsOn(event.target.value); setFieldErrors((previous) => (previous.endsOn ? { ...previous, endsOn: "" } : previous)); }} />}
                    </Field>
                </div>
              )}
            </div>
          </details>

          {uncertain && (
            <div className="banner banner-warn flex-col">
              <p>{retryable ? ti("lost") : t("fields.uncertain")}</p>
              <div className="flex flex-wrap gap-2">
                {retryable && <Button variant="secondary" loading={submitting} onClick={() => { if (attempt.current) void send(attempt.current); }}>{ti("retry")}</Button>}
                <Button variant="ghost" onClick={() => router.push("/app/invoices")}>{t("fields.checkInvoices")}</Button>
              </div>
            </div>
          )}
          {error && (
            <div role="alert" data-form-alert tabIndex={-1} className="banner banner-danger">
              <AlertTriangle size={16} aria-hidden className="mt-0.5 flex-none" />
              <span>{error}{fixOnCompany && form.companyId && <> <Link href={`/app/companies/${form.companyId}`} className="underline">{t("fields.openCompany")}</Link></>}{certError && company && fixes.length > 0 && <> <Button variant="ghost" onClick={() => setFixOpen(true)}>{t("fix.fixHere")}</Button></>}</span>
            </div>
          )}
        </form>

        <aside aria-label={ti("summary.title")} className="note-paper flex min-w-0 flex-col gap-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
          <h2 className="hidden text-[18px] font-semibold text-text lg:block">{ti("summary.title")}</h2>
          <p aria-live="polite" className="hidden break-words text-[40px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-text lg:block">{value}</p>
          <dl className="hidden flex-col lg:flex">
            <SummaryRow label={ti("summary.customer")} value={customerLine} detail={[documentLine, sendEmail ? form.customerEmail : t("summary.emailOff")].filter(Boolean).join(" · ")} />
            <SummaryRow label={ti("summary.service")} value={form.serviceDescription.trim() || ti("summary.noDescription")} detail={[serviceCode, municipalityCode && `IBGE ${municipalityCode}`].filter(Boolean).join(" · ")} />
            <SummaryRow label={ti("summary.date")} value={competence || "—"} />
            {hasDeduction && <SummaryRow label={t("summary.deduction")} value={money.format(deductionNumber)} />}
            {billingEnabled && <SummaryRow label={ti("summary.plan")} value={isLive ? ti("summary.oneNote") : ti("summary.testNote")} />}
          </dl>

          <div className="flex flex-col gap-2">
            <Button variant="ghost" onClick={calculate} loading={calculating} disabled={!canSubmit || submitting} className="w-full underline underline-offset-4">
              {calculating ? t("calculate.calculating") : t("calculate.button")}
            </Button>
            {calcError && <p role="alert" className="text-[13px] text-danger">{calcError}</p>}
            {calc && (calc.key === JSON.stringify([form, sendEmail, fiscalEnvironment])
              ? <InvoiceCalculationPanel result={calc.result} format={(amount) => money.format(Number(amount))} />
              : <p role="status" className="text-[13px] text-text-3">{t("calculate.stale")}</p>)}
          </div>

          <div data-issue-bar className="note-bar">
            <div className="flex min-w-0 flex-1 flex-col lg:hidden">
              <span className="truncate text-[13px] text-text-3">{customerLine}</span>
              <span className="truncate text-[18px] font-semibold tabular-nums text-text">{value}</span>
            </div>
            <Button type="submit" form={FORM_ID} loading={submitting} disabled={uncertain || loading} variant={blocked ? "secondary" : "primary"} className={blocked ? "min-h-12" : "btn-issue"}>
              {!submitting && <Check size={18} aria-hidden />}
              {submitLabel}
            </Button>
          </div>
          <Button variant="ghost" onClick={() => router.back()} disabled={submitting} className="w-full lg:order-last">
            {tc("cancel")}
          </Button>
          <p data-testid="environment-notice" className="text-[13px] leading-5 text-text-3">{isLive ? ti("liveNotice") : ti("testNotice")}</p>
        </aside>
      </div>
    </div>
  );
}
