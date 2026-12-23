import { redirect } from "next/navigation";

/** The NF-e and NFC-e list lives in "Notas": old addresses land on the right tab, filters kept. */
export default async function NfeListRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) query.append(name, item);
  }
  if (query.get("type") !== "nfce") query.set("type", "nfe");
  redirect(`/app/invoices?${query}`);
}
