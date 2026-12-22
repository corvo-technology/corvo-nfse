"use client";

import { useEffect, useState } from "react";
import { Check, Minus } from "lucide-react";
import { useTranslations } from "next-intl";
import { members, type RolePermissions } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { DataTable, type Column } from "@/components/ui/data-table";

/** The lines of the table; whether a role has one comes from the API, never from here. */
export const ABILITIES = [
  ["viewInvoices", "nfse.invoices.view"],
  ["issueInvoices", "nfse.invoices.issue"],
  ["manageNfe", "nfe.documents.manage"],
  ["viewCompanies", "nfse.companies.view"],
  ["manageCompanies", "nfse.companies.manage"],
  ["certificates", "nfse.certificates.manage"],
  ["apiKeys", "api_keys.manage"],
  ["integrations", "integrations.manage"],
  ["viewCredits", "credits.view"],
  ["viewPayments", "billing.payments.view"],
  ["manageBilling", "billing.manage"],
  ["team", "settings.manage"],
] as const;

type Row = (typeof ABILITIES)[number];

/** "What each role can do". */
export function RoleAbilities({ roles }: { roles: readonly string[] }) {
  const t = useTranslations("Members");
  const [permissions, setPermissions] = useState<RolePermissions | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Extra reading: without it the team list works the same, so a failure only hides the table.
    members.rolePermissions(controller.signal).then(setPermissions).catch(() => undefined);
    return () => controller.abort();
  }, []);

  if (!permissions) return null;
  const columns: Column<Row>[] = [
    { id: "ability", header: t("abilities.ability"), primary: true, cell: ([key]) => <span className="text-[13px] text-text">{t(`abilities.${key}`)}</span> },
    ...roles.map((role): Column<Row> => ({
      id: role,
      header: t(`roles.${role}.label`),
      cell: ([, permission]) => permissions[role]?.includes(permission)
        ? <><Check size={15} aria-hidden className="text-accent" /><span className="sr-only">{t("abilities.yes")}</span></>
        : <><Minus size={15} aria-hidden className="text-text-4" /><span className="sr-only">{t("abilities.no")}</span></>,
    })),
  ];

  return (
    <Card className="dash-in dash-in-1 overflow-hidden">
      <h2 className="px-4 pt-4 text-[13.5px] text-text-2">{t("abilities.title")}</h2>
      <DataTable columns={columns} rows={[...ABILITIES]} rowKey={([key]) => key} caption={t("abilities.title")} />
    </Card>
  );
}
