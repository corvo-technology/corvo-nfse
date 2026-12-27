import { request, unwrap } from "./api";

type Envelope<T> = { data: T };
/** Types mirror api/src/modules/account-deletion (HTTP contract). */
export interface DeletionStatus {
  days: number;
  workspace: { id: string; confirmName: string; isOwner: boolean; scheduledAt: string | null; scope: "workspace" | "account" | null };
  account: { scheduledAt: string | null; ownedWorkspaces: string[] };
}
export type DeletionTarget = "workspace" | "account";
export interface DeletionConfirmation { name: string; challengeId: string; code: string }

const call = async <T>(path: string, init?: RequestInit) => unwrap(await request<Envelope<T>>(path, init));

export const deletion = {
  status: (signal?: AbortSignal) => call<DeletionStatus>("/account-deletion", { signal }),
  sendCode: (target: DeletionTarget) => call<{ challengeId: string; resendAvailableAt: string }>("/account-deletion/code", { method: "POST", body: JSON.stringify({ target }) }),
  confirm: (target: DeletionTarget, input: DeletionConfirmation) => call<DeletionStatus>(`/account-deletion/${target}`, { method: "POST", body: JSON.stringify(input) }),
  undo: (target: DeletionTarget) => call<DeletionStatus>(`/account-deletion/${target}`, { method: "DELETE" }),
};
