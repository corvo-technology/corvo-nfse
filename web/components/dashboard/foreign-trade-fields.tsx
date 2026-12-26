"use client";

import { useTranslations } from "next-intl";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  CURRENCIES, OTHER_CURRENCY, RELATIONSHIPS, SEND_TO_MDIC, SERVICE_MODES, SUPPORT_MECHANISMS_PROVIDER, SUPPORT_MECHANISMS_TAKER, TEMPORARY_GOODS,
  foreignTradeErrors, type ForeignTradeForm,
} from "@/lib/foreign-trade";

interface Props {
  value: ForeignTradeForm;
  onChange: (patch: Partial<ForeignTradeForm>) => void;
  /** Messages from the API, by field name of `ForeignTradeForm`. */
  apiErrors?: Partial<Record<keyof ForeignTradeForm, string>>;
  /** After a try to issue: the empty required fields say so too. */
  showRequired?: boolean;
}

/** "Comércio exterior" section: shown only when the customer is abroad (DPS `serv/comExt` group). Selects start empty. */
export function ForeignTradeFields({ value, onChange, apiErrors = {}, showRequired = false }: Props) {
  const t = useTranslations("Invoices.foreignTrade");
  const ti = useTranslations("InvoiceIssue");
  const codes = foreignTradeErrors(value);
  // An empty required field only complains after a try to issue; a wrong value complains right away.
  const error = (key: keyof ForeignTradeForm) => apiErrors[key] || (codes[key] && codes[key] !== "required" ? t(`errors.${codes[key]}`) : codes[key] && showRequired ? ti("errors.required") : undefined);
  const text = (key: keyof ForeignTradeForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ [key]: e.target.value });
  const digits = (key: keyof ForeignTradeForm, max: number) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ [key]: e.target.value.replace(/\D/g, "").slice(0, max) });
  const select = (key: keyof ForeignTradeForm, label: string, options: readonly (readonly [string, string])[], hint?: string) => (
    <Field label={label} error={error(key)} required hint={hint}>
      {(c) => (
        <Select {...c} value={value[key]} onChange={text(key)} required>
          <option value="">{t("select")}</option>
          {options.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </Select>
      )}
    </Field>
  );

  return (
    <section aria-labelledby="foreign-trade-title" className="flex flex-col gap-4 rounded-[10px] border border-border-strong p-4">
      <div className="flex flex-col gap-1">
        <h3 id="foreign-trade-title" className="text-[14px] font-semibold text-text-1">{t("title")}</h3>
        <p className="text-[13px] text-text-3">{t("intro")}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {select("serviceMode", t("serviceMode"), SERVICE_MODES)}
        {select("relationship", t("relationship"), RELATIONSHIPS)}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("currency")} error={error("currency")} required>
          {(c) => (
            <Select {...c} value={value.currency} onChange={text("currency")} required>
              <option value="">{t("select")}</option>
              {CURRENCIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              <option value={OTHER_CURRENCY}>{t("otherCurrency")}</option>
            </Select>
          )}
        </Field>
        <Field label={t("amountInCurrency")} error={error("amountInCurrency")} required hint={t("amountInCurrencyHint")}>
          {(c) => <input {...c} type="text" inputMode="decimal" className="field font-mono" maxLength={20} value={value.amountInCurrency} onChange={text("amountInCurrency")} autoComplete="off" required />}
        </Field>
      </div>
      {value.currency === OTHER_CURRENCY && (
        <Field label={t("currencyCode")} error={error("currencyOther")} required hint={t("currencyCodeHint")}>
          {(c) => <input {...c} type="text" inputMode="numeric" className="field font-mono" maxLength={3} value={value.currencyOther} onChange={digits("currencyOther", 3)} autoComplete="off" required />}
        </Field>
      )}
      {select("supportMechanismProvider", t("supportMechanismProvider"), SUPPORT_MECHANISMS_PROVIDER)}
      {select("supportMechanismTaker", t("supportMechanismTaker"), SUPPORT_MECHANISMS_TAKER)}
      {select("temporaryGoodsMovement", t("temporaryGoodsMovement"), TEMPORARY_GOODS)}
      {value.temporaryGoodsMovement === "2" && (
        <Field label={t("importDeclarationNumber")} error={error("importDeclarationNumber")} required>
          {(c) => <input {...c} type="text" className="field font-mono" maxLength={15} value={value.importDeclarationNumber} onChange={text("importDeclarationNumber")} autoComplete="off" required />}
        </Field>
      )}
      {value.temporaryGoodsMovement === "3" && (
        <Field label={t("exportRegistrationNumber")} error={error("exportRegistrationNumber")} required>
          {(c) => <input {...c} type="text" className="field font-mono" maxLength={14} value={value.exportRegistrationNumber} onChange={text("exportRegistrationNumber")} autoComplete="off" required />}
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("invoiceNumber")} error={error("invoiceNumber")} optionalLabel={t("optional")}>
          {(c) => <input {...c} type="text" inputMode="numeric" className="field font-mono" maxLength={20} value={value.invoiceNumber} onChange={digits("invoiceNumber", 20)} autoComplete="off" />}
        </Field>
        <Field label={t("exchangeContractNumber")} error={error("exchangeContractNumber")} optionalLabel={t("optional")}>
          {(c) => <input {...c} type="text" inputMode="numeric" className="field font-mono" maxLength={20} value={value.exchangeContractNumber} onChange={digits("exchangeContractNumber", 20)} autoComplete="off" />}
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("sendToMdic")} error={error("sendToMdic")} optionalLabel={t("optional")} hint={t("sendToMdicHint")}>
          {(c) => (
            <Select {...c} value={value.sendToMdic} onChange={text("sendToMdic")}>
              <option value="">{t("select")}</option>
              {SEND_TO_MDIC.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </Select>
          )}
        </Field>
        <Field label={t("resultCountry")} error={error("resultCountry")} optionalLabel={t("optional")} hint={t("resultCountryHint")}>
          {(c) => <input {...c} type="text" className="field font-mono uppercase" maxLength={2} value={value.resultCountry} onChange={text("resultCountry")} autoComplete="off" />}
        </Field>
      </div>
    </section>
  );
}
