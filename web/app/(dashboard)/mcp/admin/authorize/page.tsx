"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { notFound, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { platformAdmin, type PlatformMcpConsent, type PlatformMcpConsentParams } from "@/lib/platform-admin";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CorvoWordmark } from "@/components/ui/corvo-logo";
import { Field, Input } from "@/components/ui/input";

const REQUIRED = ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method"] as const;

function readParams(search: URLSearchParams): PlatformMcpConsentParams | null {
  for (const key of REQUIRED) if (!search.get(key)) return null;
  return {
    client_id: search.get("client_id")!,
    redirect_uri: search.get("redirect_uri")!,
    scope: search.get("scope") || undefined,
    state: search.get("state")!,
    code_challenge: search.get("code_challenge")!,
    code_challenge_method: search.get("code_challenge_method")!,
  };
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-bg px-4 py-10 text-text">
      <CorvoWordmark size={18} variant="green" />
      <Card className="w-full max-w-[440px] p-6">{children}</Card>
    </div>
  );
}

/** Consent of the administrative MCP: scopes, then a fresh e-mail code. Anyone else gets "not found". */
function AuthorizeContent() {
  const t = useTranslations("AdminMcpAuthorize");
  const search = useSearchParams();
  const router = useRouter();
  const { status } = useAuth();
  const params = useMemo(() => readParams(search), [search]);
  const [context, setContext] = useState<PlatformMcpConsent | null>(null);
  const [missing, setMissing] = useState(false);
  const [extras, setExtras] = useState<string[]>([]);
  const [challenge, setChallenge] = useState<{ id: string; target: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"code" | "allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"allowed" | "denied" | null>(null);

  useEffect(() => {
    if (status !== "anonymous") return;
    const next = encodeURIComponent(`/mcp/admin/authorize?${search.toString()}`);
    router.replace(`/login?mode=login&next=${next}`);
  }, [status, search, router]);

  useEffect(() => {
    if (status !== "authenticated" || !params) return;
    const controller = new AbortController();
    platformAdmin.mcpConsent(params, controller.signal).then(setContext, (cause: unknown) => {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 404) setMissing(true);
      else setError(cause instanceof ApiError && cause.status === 400 ? t("errors.invalid") : t("errors.generic"));
    });
    return () => controller.abort();
  }, [status, params, t]);

  if (missing) notFound();

  const scopes = context?.scopes.filter((scope) => scope.required || extras.includes(scope.name)).map((scope) => scope.name) ?? [];

  const message = (cause: unknown) => {
    if (cause instanceof ApiError && cause.code === "OTP_INVALID_OR_EXPIRED") return t("errors.code");
    if (cause instanceof ApiError && cause.status === 429) return t("errors.wait");
    return t("errors.generic");
  };

  const sendCode = async () => {
    if (!params || busy) return;
    setBusy("code");
    setError(null);
    try {
      const sent = await platformAdmin.mcpConsentCode(params, scopes);
      setChallenge({ id: sent.challengeId, target: sent.targetMasked });
      setCode("");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(null);
    }
  };

  const decide = async (decision: "allow" | "deny") => {
    if (!params || busy) return;
    setBusy(decision);
    setError(null);
    try {
      const { redirect_url } = await platformAdmin.mcpConsentDecide(
        params,
        decision,
        decision === "allow" && challenge ? { scopes, challenge_id: challenge.id, otp_code: code } : {},
      );
      setDone(decision === "allow" ? "allowed" : "denied");
      window.location.assign(redirect_url);
    } catch (cause) {
      setError(message(cause));
      setBusy(null);
    }
  };

  if (done) {
    return (
      <Shell>
        <p role="status" className="text-center text-sm">{t(done)}</p>
      </Shell>
    );
  }

  if (!context) {
    const failure = !params && status === "authenticated" ? t("errors.invalid") : error;
    return (
      <Shell>
        {failure ? <p role="alert" className="text-sm text-danger">{failure}</p> : <p className="text-center text-sm text-text-3">{t("loading")}</p>}
      </Shell>
    );
  }

  return (
    <Shell>
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void (challenge ? decide("allow") : sendCode());
        }}
      >
        <div className="flex flex-col gap-1">
          <h1 className="text-[17px] font-medium leading-snug">{t("wants", { name: context.client.name })}</h1>
          <p className="text-[13px] text-text-3">{t("returnTo", { host: context.redirect_host })}</p>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-medium">{t("scopesTitle")}</legend>
          {context.scopes.map((scope) => (
            <label key={scope.name} className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-border px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={scope.required || extras.includes(scope.name)}
                disabled={scope.required || busy !== null}
                onChange={(event) => {
                  // The code is bound to the scopes: changing them asks for a new one.
                  setChallenge(null);
                  setExtras((current) => (event.target.checked ? [...current, scope.name] : current.filter((name) => name !== scope.name)));
                }}
              />
              <span className="flex flex-col">
                <span>{t(scope.name === "platform:roadmap" ? "scopes.roadmap" : "scopes.read")}</span>
                <span className="text-[12px] text-text-3">{t(scope.name === "platform:roadmap" ? "scopes.roadmapHint" : "scopes.readHint")}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {challenge && (
          <Field label={t("code")} hint={t("codeHint", { target: challenge.target })} required>
            {(control) => (
              <Input {...control} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
            )}
          </Field>
        )}

        {error && <p role="alert" className="text-sm text-danger">{error}</p>}

        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="flex-1" disabled={busy !== null} loading={busy === "deny"} onClick={() => void decide("deny")}>{t("deny")}</Button>
          {challenge ? (
            <Button type="submit" className="flex-1" disabled={busy !== null || code.length !== 6} loading={busy === "allow"}>{t("allow")}</Button>
          ) : (
            <Button type="submit" className="flex-1" disabled={busy !== null} loading={busy === "code"}>{t("sendCode")}</Button>
          )}
        </div>
        {challenge && (
          <button type="button" className="cursor-pointer text-[13px] text-text-3 underline-offset-2 hover:underline" disabled={busy !== null} onClick={() => void sendCode()}>
            {t("resend")}
          </button>
        )}
      </form>
    </Shell>
  );
}

export default function AdminMcpAuthorizePage() {
  return (
    <Suspense fallback={null}>
      <AuthorizeContent />
    </Suspense>
  );
}
