"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { workspaceLabel } from "@/lib/workspaces";
import { CreateWorkspaceDialog } from "@/components/dashboard/create-workspace-dialog";

const ITEM = "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[14px] text-text-2 transition-colors hover:bg-hover hover:text-text disabled:cursor-default disabled:opacity-60";

/** The workspace the person is in, the others they belong to, and how to create or rename one. */
export function WorkspaceSwitcher({ onSwitch, disabled }: { onSwitch: (tenantId: string) => void; disabled?: boolean }) {
  const t = useTranslations("Workspace");
  const roles = useTranslations("Members.roles");
  const { session, can } = useAuth();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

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
          <ul aria-label={t("list")} className="max-h-[50dvh] overflow-y-auto">
            {tenants.map((item) => {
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
                      <span className="truncate">{workspaceLabel(item, tenants, t("unnamed"))}</span>
                      {standing(item) && <span className="truncate text-[12.5px] text-text-3">{standing(item)}</span>}
                    </span>
                    {active && <Check size={14} aria-hidden className="flex-none" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-1.5 border-t border-border pt-1.5">
            <button type="button" className={ITEM} onClick={() => { setOpen(false); setCreating(true); }}>
              <Plus size={14} aria-hidden />
              {t("create")}
            </button>
            {can("settings.manage") && can("billing.view") && (
              <Link href="/app/settings#workspace" className={ITEM} onClick={() => setOpen(false)}>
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
