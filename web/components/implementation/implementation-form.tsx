"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { Turnstile, type TurnstileHandle } from "@/components/turnstile";
import { BUTTON_GREEN, BUTTON_OUTLINE } from "@/components/site/ui";
import {
  EMPTY_VALUES,
  FIELD_ORDER,
  ISSUES,
  SERVERS,
  VOLUMES,
  implementationBody,
  validateImplementation,
  type FieldError,
  type ImplementationField,
  type ImplementationValues,
  TURNSTILE_ACTION,
} from "@/lib/implementation";
import { CONTACT_EMAIL } from "@/lib/structured-data";
import { cn } from "@/lib/utils";

const BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/proxy/v1";

export interface ImplementationFormText {
  title: string;
  lead: string;
  name: string;
  company: string;
  email: string;
  whatsapp: string;
  optional: string;
  issues: string;
  issuesHint: string;
  issueOptions: Record<(typeof ISSUES)[number], string>;
  volume: string;
  volumeOptions: Record<(typeof VOLUMES)[number], string>;
  server: string;
  serverOptions: Record<(typeof SERVERS)[number], string>;
  submit: string;
  sending: string;
  retry: string;
  privacy: string;
  privacyLink: string;
  errors: Record<FieldError | "network" | "unavailable" | "robot" | "tooMany" | "invalid", string>;
  success: { title: string; body: string; edit: string };
}

type Failure = "network" | "unavailable" | "robot" | "tooMany" | "invalid";

const INPUT =
  "min-h-12 w-full rounded-[8px] border border-[#6b6b6b] bg-bg px-3.5 text-[16px] text-white focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent aria-[invalid=true]:border-danger";
const CHOICE =
  "flex min-h-[46px] min-w-0 cursor-pointer items-center justify-center rounded-[8px] border border-[#6b6b6b] bg-bg px-0.5 text-center text-[15px] font-semibold text-text has-[:checked]:border-accent has-[:checked]:bg-[#17382d] has-[:checked]:text-[#7ff0c9] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-[3px] has-[:focus-visible]:outline-accent";
const LABEL = "text-[15px] font-semibold";
const OPTIONAL = "font-normal text-[#a8a8a8]";

/** The API's field names, to put its refusal next to the right field. */
const API_FIELD: Record<string, FieldError> = { name: "name", company: "company", email: "emailInvalid", whatsapp: "whatsapp", issues: "issues" };

const subscribe = () => () => {};

function ErrorText({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} className="text-[14px] leading-snug text-danger">{children}</p>;
}

/** A group of real radios or checkboxes drawn as buttons. */
function Choices<T extends string>({ name, type, legend, note, options, labels, checked, onChange, error }: {
  name: string;
  type: "radio" | "checkbox";
  legend: string;
  note: string;
  options: readonly T[];
  labels: Record<T, string>;
  checked: (option: T) => boolean;
  onChange: (option: T, on: boolean) => void;
  error?: string;
}) {
  return (
    <fieldset className="min-w-0" aria-describedby={error ? `${name}-error` : undefined}>
      <legend className={cn(LABEL, "mb-2")}>{legend} <span className={OPTIONAL}>{note}</span></legend>
      <div className="grid grid-cols-3 gap-1.5">
        {options.map((option) => (
          <label key={option} className={cn(CHOICE, error && "border-danger")}>
            <input
              type={type}
              name={name}
              value={option}
              checked={checked(option)}
              aria-invalid={error && type === "checkbox" ? true : undefined}
              onChange={(event) => onChange(option, event.target.checked)}
              className="sr-only"
            />
            {labels[option]}
          </label>
        ))}
      </div>
      {error && <div className="mt-2"><ErrorText id={`${name}-error`}>{error}</ErrorText></div>}
    </fieldset>
  );
}

export function ImplementationForm({ locale, siteKey, text }: { locale: string; siteKey: string | null; text: ImplementationFormText }) {
  const [values, setValues] = useState<ImplementationValues>(EMPTY_VALUES);
  const [errors, setErrors] = useState<Partial<Record<ImplementationField, FieldError>>>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  /** False on the server and until hydration: the button cannot submit before the form works. */
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const form = useRef<HTMLFormElement>(null);
  const successTitle = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const turnstile = useRef<TurnstileHandle>(null);
  const busy = useRef(false);

  useEffect(() => { if (sent) successTitle.current?.focus(); }, [sent]);
  useEffect(() => { if (failure) alert.current?.focus(); }, [failure]);

  const set = <K extends keyof ImplementationValues>(key: K, value: ImplementationValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const focusFirst = (found: Partial<Record<ImplementationField, FieldError>>) => {
    const field = FIELD_ORDER.find((key) => found[key]);
    if (field) form.current?.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus();
  };

  async function send(): Promise<void> {
    let token: string | undefined;
    if (siteKey) {
      const proof = await turnstile.current?.token();
      if (!proof) return setFailure("robot");
      token = proof;
    }
    let response: Response;
    try {
      response = await fetch(`${BASE}/public/implementation-requests`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify(implementationBody(values, token)),
        signal: AbortSignal.timeout(35_000),
      });
    } catch {
      turnstile.current?.reset();
      return setFailure("network");
    }
    turnstile.current?.reset();
    if (response.ok) return setSent(true);
    if (response.status === 403) return setFailure("robot");
    if (response.status === 429) return setFailure("tooMany");
    if (response.status === 400) {
      const body = (await response.json().catch(() => null)) as { details?: { field?: string }[] } | null;
      const found: Partial<Record<ImplementationField, FieldError>> = {};
      for (const { field } of body?.details ?? []) if (field && API_FIELD[field]) found[field as ImplementationField] = API_FIELD[field];
      if (Object.keys(found).length === 0) return setFailure("invalid");
      setErrors(found);
      return focusFirst(found);
    }
    setFailure("unavailable");
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy.current) return;
    const found = validateImplementation(values);
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return focusFirst(found);
    busy.current = true;
    setSending(true);
    try {
      await send();
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  const message = (field: ImplementationField) => {
    const key = errors[field];
    return key ? text.errors[key] : undefined;
  };

  const input = (field: "name" | "company" | "email" | "whatsapp", label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => {
    const error = message(field);
    const id = `implementation-${field}`;
    return (
      <div className="flex min-w-0 flex-col gap-[7px]">
        <label htmlFor={id} className={LABEL}>
          {label}
          {field === "whatsapp" && <span className={OPTIONAL}> {text.optional}</span>}
        </label>
        <input
          {...props}
          id={id}
          name={field}
          value={values[field]}
          onChange={(event) => set(field, event.target.value)}
          aria-required={field === "whatsapp" ? undefined : true}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={INPUT}
        />
        {error && <ErrorText id={`${id}-error`}>{error}</ErrorText>}
      </div>
    );
  };

  return (
    <>
      {sent && (
        <div className="flex flex-col items-start gap-3.5 py-3">
          <svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true" className="text-accent">
            <circle cx="22" cy="22" r="21" stroke="currentColor" strokeWidth="2" />
            <path d="M13.5 22.5l6 6 11-12.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h2 ref={successTitle} tabIndex={-1} className="text-[26px] font-semibold leading-tight tracking-[-0.02em] outline-none">{text.success.title}</h2>
          <p className="text-[16.5px] leading-[1.55] text-[#cfcfcf]">{text.success.body}</p>
          <button type="button" onClick={() => setSent(false)} className={BUTTON_OUTLINE}>{text.success.edit}</button>
        </div>
      )}
      {/* Kept mounted after success: "fix my data" brings back what was typed, and the widget stays. */}
      <form ref={form} method="post" noValidate onSubmit={submit} hidden={sent} className={cn("ph-no-capture flex-col gap-[18px]", sent ? "hidden" : "flex")}>
        <div>
          <h2 className="text-[24px] font-semibold leading-tight tracking-[-0.02em]">{text.title}</h2>
          <p className="mt-1.5 text-[15.5px] leading-normal text-[#a8a8a8]">{text.lead}</p>
        </div>
        {input("name", text.name, { type: "text", autoComplete: "name", maxLength: 100, enterKeyHint: "next" })}
        {input("company", text.company, { type: "text", autoComplete: "organization", maxLength: 120, enterKeyHint: "next" })}
        <div className="grid gap-x-3.5 gap-y-[18px] sm:grid-cols-2">
          {input("email", text.email, { type: "email", inputMode: "email", autoComplete: "email", autoCapitalize: "none", spellCheck: false, maxLength: 254, enterKeyHint: "next" })}
          {input("whatsapp", text.whatsapp, { type: "tel", inputMode: "tel", autoComplete: "tel", maxLength: 20, enterKeyHint: "next" })}
        </div>
        <Choices
          name="issues"
          type="checkbox"
          legend={text.issues}
          note={text.issuesHint}
          options={ISSUES}
          labels={text.issueOptions}
          checked={(id) => values.issues.includes(id)}
          onChange={(id, on) => set("issues", on ? [...values.issues, id] : values.issues.filter((value) => value !== id))}
          error={message("issues")}
        />
        <Choices name="volume" type="radio" legend={text.volume} note={text.optional} options={VOLUMES} labels={text.volumeOptions} checked={(id) => values.volume === id} onChange={(id) => set("volume", id)} />
        <Choices name="server" type="radio" legend={text.server} note={text.optional} options={SERVERS} labels={text.serverOptions} checked={(id) => values.server === id} onChange={(id) => set("server", id)} />
        {siteKey && <Turnstile ref={turnstile} siteKey={siteKey} locale={locale} action={TURNSTILE_ACTION} />}
        {failure && (
          <div ref={alert} role="alert" tabIndex={-1} className="flex flex-col items-start gap-3 rounded-[8px] border border-danger-border bg-danger-surface p-4 text-[15px] leading-normal">
            <p>
              {text.errors[failure].split("{email}").map((part, index) => (
                <span key={index}>
                  {index > 0 && <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-accent underline underline-offset-4">{CONTACT_EMAIL}</a>}
                  {part}
                </span>
              ))}
            </p>
            <button type="button" onClick={() => void submit()} disabled={sending} className={BUTTON_OUTLINE}>{text.retry}</button>
          </div>
        )}
        <button type="submit" disabled={!ready || sending} className={cn(BUTTON_GREEN, "min-h-[52px] rounded-[8px] text-[16.5px]", sending && "cursor-wait opacity-70")}>
          {sending ? text.sending : text.submit}
        </button>
        <p className="text-[14px] leading-normal text-[#a8a8a8]">
          {text.privacy}{" "}
          <Link href={`/${locale}/privacy`} className="text-accent underline underline-offset-4">{text.privacyLink}</Link>
        </p>
      </form>
    </>
  );
}
