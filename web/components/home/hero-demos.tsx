import { useTranslations } from "next-intl";
import { InvoiceNote, TerminalWindow, type InvoiceNoteText } from "@/components/site/blocks";
import { Tabs } from "@/components/site/tabs";
import { NoBreakTerms } from "@/lib/blog/inline";

/** The same request the official Node SDK documents (lib/sdks.ts), with the customer the note shows. */
const API_SAMPLE = `await corvo.invoices.create({
  companyTaxId: "11222333000181",
  customer: { taxId: "12345678000195",
    name: "Padaria Estrela",
    email: "fin@padaria.example" },
  service: { description: "Consultoria" },
  amount: 450, email: true,
  competenceDate: "2026-12-22",
});`;

/** The three ways a note goes out, each with its window and the paper note over it. */
export function HeroDemos() {
  const t = useTranslations("Home.demos");
  const note = useTranslations("Site.note");
  const text: InvoiceNoteText = {
    kind: note("kind"),
    status: note("status"),
    serviceLabel: note("service"),
    customerLabel: note("customer"),
    sentLabel: note("sentLabel"),
    sent: note("sent"),
  };
  const consulting = <InvoiceNote amount={t("ai.amount")} service={t("ai.service")} customer="Padaria Estrela" text={text} />;

  return (
    <Tabs
      label={t("label")}
      items={[
        {
          id: "sale",
          label: t("sale.tab"),
          content: (
            <>
              <TerminalWindow title={t("sale.window")} tag="Hotmart">
                <div className="px-5 pb-[64px] pt-5">
                  <p className="text-[18px] font-semibold">{t("sale.product")}</p>
                  <p className="mt-1 text-[15px] text-text-2">{t("sale.buyer")}</p>
                  <p className="mt-3 text-[28px] font-semibold tracking-[-0.02em] tabular-nums">{t("sale.amount")}</p>
                </div>
              </TerminalWindow>
              <InvoiceNote amount={t("sale.amount")} service={t("sale.product")} customer="Maria Souza" text={text} />
            </>
          ),
        },
        {
          id: "ai",
          label: t("ai.tab"),
          content: (
            <>
              <TerminalWindow title={t("ai.window")} tag={t("ai.tag")}>
                <div className="flex flex-col gap-3 px-5 pb-[64px] pt-5 text-[15px] leading-[1.5]">
                  <p className="ml-8 rounded-[8px] bg-white/[0.07] px-4 py-3"><span className="sr-only">{t("you")}: </span><NoBreakTerms text={t("ai.prompt")} /></p>
                  <p className="mr-8 border-l-2 border-accent pl-3 text-text-2"><span className="sr-only">Claude: </span><NoBreakTerms text={t("ai.reply")} /></p>
                </div>
              </TerminalWindow>
              {consulting}
            </>
          ),
        },
        {
          id: "api",
          label: t("api.tab"),
          content: (
            <>
              <TerminalWindow title={t("api.window")} tag="Node.js">
                <pre tabIndex={0} className="overflow-x-auto px-5 pb-[60px] pt-4 font-mono text-[12.5px] leading-[1.6] text-text-2">
                  <code>{API_SAMPLE}</code>
                </pre>
              </TerminalWindow>
              {consulting}
            </>
          ),
        },
      ]}
    />
  );
}
