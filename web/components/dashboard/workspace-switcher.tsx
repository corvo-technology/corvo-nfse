"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { sharersOf, useSharedPlan } from "@/lib/shared-plan";
import { useWorkspaceUsage } from "@/lib/use-workspace-usage";
import { workspaceLabel } from "@/lib/workspaces";
import { CreateWorkspaceDialog } from "@/components/dashboard/create-workspace-dialog";

const ITEM = "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[14px] text-text-2 transition-colors hover:bg-hover hover:text-text disabled:cursor-default disabled:opacity-60";

/** The workspace the person is in, the others they belong to, and how to create or rename one. */
export function WorkspaceSwitcher({ onSwitch, disabled }: { onSwitch: (tenantId: string) => void; disabled?: boolean }) {
  const t = useTranslations("Workspace");
  const ts = useTranslations("SharedPlan.switcher");
  const roles = useTranslations("Members.roles");
  const { session, can } = useAuth();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const shared = useSharedPlan();
  // Read only once the menu is open, and only where it has something to say: on a principal.
  const usage = useWorkspaceUsage(open && sharersOf(session?.activeTenantId, session?.availableTenants ?? []).length > 0);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
    const onDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (!session) return null;
  const tenants = session.availableTenants;
  const current = tenants.find((item) => item.tenantId === session.activeTenantId);
  const currentName = current ? workspaceLabel(current, tenants, t("unnamed")) : t("unnamed");

  // Whose it is, so the person knows where they are about to work.
  const standing = (item: (typeof tenants)[number]) => {
    if (item.isOwner === undefined) return null;
    if (!item.isOwner) return t("guest", { role: roles.has(`${item.role}.label`) ? roles(`${item.role}.label`) : item.role });
    if (item.planActive == null) return t("owner");
    return item.planActive ? t("ownerWithPlan") : t("ownerWithoutPlan");
  };

  type Tenant = (typeof tenants)[number];
  const label = (item: Tenant) => workspaceLabel(item, tenants, t("unnamed"));
  const payer = usage.data?.role === "payer" ? usage.data : null;

  // Groups only for who owns a plan that other workspaces use; everyone else gets the plain list.
  const principals = tenants.filter((item) => item.isOwner === true && sharersOf(item.tenantId, tenants).length > 0);
  const groups: { key: string; title: string | null; items: { tenant: Tenant; sub: string | null }[] }[] = [];
  if (principals.length === 0) {
    groups.push({ key: "all", title: null, items: tenants.map((tenant) => ({ tenant, sub: standing(tenant) })) });
  } else {
    const grouped = new Set<string>();
    for (const principal of principals) {
      const sharers = sharersOf(principal.tenantId, tenants);
      for (const item of [principal, ...sharers]) grouped.add(item.tenantId);
      // Inside a shared workspace the plan has no name and no total.
      const plan = shared ? null : (principal.planName ?? sharers.find((item) => item.planName)?.planName);
      const here = principal.tenantId === session.activeTenantId ? payer : null;
      const title = !plan ? ts("sharedPlan") : here ? ts("planLeft", { plan, count: here.remaining }) : ts("plan", { plan });
      const sharerSub = (item: Tenant) => {
        const row = here?.workspaces.find((entry) => entry.id === item.tenantId);
        if (!row) return ts("usesPlanOf", { name: label(principal) });
        return row.monthlyLimit === null || row.remaining === null ? ts("noLimit") : ts("untilLimit", { count: row.remaining });
      };
      groups.push({ key: principal.tenantId, title, items: [{ tenant: principal, sub: ts("principal") }, ...sharers.map((tenant) => ({ tenant, sub: sharerSub(tenant) }))] });
    }
    const rest = tenants.filter((item) => !grouped.has(item.tenantId));
    // A workspace of someone else that uses another plan is not one "with its own plan".
    const own = rest.filter((item) => item.sharesPlan !== true);
    const guests = rest.filter((item) => item.sharesPlan === true);
    if (own.length > 0) groups.push({ key: "own", title: ts("ownPlan"), items: own.map((tenant) => ({ tenant, sub: (tenant.isOwner && !shared && tenant.planName) || standing(tenant) })) });
    if (guests.length > 0) groups.push({ key: "guest", title: ts("guests"), items: guests.map((tenant) => ({ tenant, sub: standing(tenant) })) });
  }

  return (
    <div
      ref={root}
      className="min-w-0 sm:relative"
      // Tabbing out of the list closes it.
      onBlur={(event) => { if (event.relatedTarget && !root.current?.contains(event.relatedTarget as Node)) setOpen(false); }}
    >
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t("switcherLabel", { name: currentName })}
        className="flex h-11 min-w-11 max-w-[10rem] cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface-alt px-3 text-[14px] text-text-2 transition-colors hover:bg-hover hover:text-text sm:max-w-60"
      >
        <span className="truncate">{currentName}</span>
        <ChevronDown size={13} aria-hidden className="flex-none" />
      </button>
      {open && (
        <div ref={panel} id={panelId} className="absolute inset-x-3 top-14 z-30 rounded-xl border border-border bg-surface p-1.5 shadow-xl sm:inset-x-auto sm:left-0 sm:top-12 sm:w-72">
          <div className="max-h-[50dvh] overflow-y-auto">
            {groups.map((group) => (
              <div key={group.key}>
                {group.title && <p aria-hidden className="px-2.5 pb-1 pt-2 text-[12.5px] text-text-3">{group.title}</p>}
                <ul aria-label={group.title ?? t("list")}>
                  {group.items.map(({ tenant: item, sub }) => {
                    const active = item.tenantId === session.activeTenantId;
                    return (
                      <li key={item.tenantId}>
                        <button
                          type="button"
                          className={ITEM}
                          aria-current={active ? "true" : undefined}
                          onClick={() => { setOpen(false); if (!active) onSwitch(item.tenantId); else trigger.current?.focus(); }}
                        >
                          <span className="flex min-w-0 flex-1 flex-col py-1">
                            <span className="truncate">{label(item)}</span>
                            {sub && <span className="truncate text-[12.5px] text-text-3">{sub}</span>}
                          </span>
                          {active && <Check size={14} aria-hidden className="flex-none" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-1.5 border-t border-border pt-1.5">
            <button type="button" className={ITEM} onClick={() => { setOpen(false); setCreating(true); }}>
              <Plus size={14} aria-hidden />
              {t("create")}
            </button>
            {can("settings.manage") && can("billing.view") && (
              <Link href="/app/settings/workspace#workspace" className={ITEM} onClick={() => setOpen(false)}>
                <Pencil size={14} aria-hidden />
                {t("rename")}
              </Link>
            )}
          </div>
        </div>
      )}
      {creating && <CreateWorkspaceDialog onClose={() => { setCreating(false); trigger.current?.focus(); }} />}
    </div>
  );
}
